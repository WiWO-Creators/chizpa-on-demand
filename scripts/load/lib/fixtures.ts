/**
 * Preparación del entorno aislado de pruebas: base Postgres propia con las
 * migraciones y el catálogo de costos, Redis (base 7), bucket S3 y equipos
 * con créditos.
 */
import { randomUUID } from "node:crypto";
import { grant } from "@chizpa/credits";
import { createDb, type Database, schema } from "@chizpa/db";
import { createStorage } from "@chizpa/storage";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { Redis } from "ioredis";
import postgres from "postgres";
import { creditCostSeeds } from "../../../packages/db/src/seed-data";
import { type LoadConfig, loadDatabaseName, REPO_ROOT } from "./config";

const MIGRATIONS_DIR = `${REPO_ROOT}/packages/db/migrations`;
const HUNDREDTHS = 100;

/**
 * Crea la base de pruebas con migraciones y catálogo de costos.
 * @param config Configuración aislada.
 * @param reset Si es `true`, la borra y la recrea desde cero.
 * @returns Cliente Drizzle sobre la base de pruebas.
 */
export async function ensureLoadDatabase(config: LoadConfig, reset: boolean): Promise<Database> {
  const name = loadDatabaseName();
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`Nombre de base inválido: ${name}`);
  const admin = postgres(config.adminDbUrl, { max: 1, onnotice: () => undefined });
  try {
    if (reset) await admin.unsafe(`drop database if exists ${name} with (force)`);
    const [exists] = await admin`select 1 as ok from pg_database where datname = ${name}`;
    if (!exists) await admin.unsafe(`create database ${name}`);
  } finally {
    await admin.end();
  }
  const migrator = postgres(config.dbUrl, { max: 1, onnotice: () => undefined });
  await migrate(drizzle(migrator), { migrationsFolder: MIGRATIONS_DIR });
  await migrator.end();
  const db = createDb(config.dbUrl, { max: 20 });
  for (const cost of creditCostSeeds) {
    await db
      .insert(schema.creditCosts)
      .values(cost)
      .onConflictDoUpdate({ target: schema.creditCosts.operation, set: { unit: cost.unit, cost: cost.cost } });
  }
  return db;
}

/**
 * Vacía la base de Redis exclusiva de las pruebas (nunca la 0 de desarrollo).
 * @param redisUrl URL con la base de pruebas.
 * @throws Error si la URL apunta a la base 0.
 */
export async function flushLoadRedis(redisUrl: string): Promise<void> {
  if (new URL(redisUrl).pathname === "/0" || new URL(redisUrl).pathname === "/") throw new Error("Se niega a vaciar la base 0 de Redis.");
  const redis = new Redis(redisUrl);
  await redis.flushdb();
  redis.disconnect();
}

/**
 * Crea el bucket de pruebas si no existe.
 * @param config Configuración aislada.
 */
export async function ensureLoadBucket(config: LoadConfig) {
  const storage = createStorage({ ...config.s3 });
  await storage.ensureBucket();
  return storage;
}

export interface Fixture {
  teamId: string;
  userId: string;
  brandId: string;
}

/**
 * Crea usuario, equipo, membresía, marca y un grant de créditos.
 * @param db Base de pruebas.
 * @param credits Créditos del grant (0 = sin grant).
 * @param label Prefijo legible para el nombre.
 */
export async function createTeam(db: Database, credits: number, label = "load"): Promise<Fixture> {
  const key = randomUUID().slice(0, 8);
  const userId = `${label}-user-${key}`;
  const teamId = `${label}-team-${key}`;
  await db.insert(schema.user).values({ id: userId, name: `Carga ${key}`, email: `${userId}@load.chizpa.test` });
  await db.insert(schema.organization).values({ id: teamId, name: `Equipo ${key}`, slug: teamId });
  await db.insert(schema.member).values({ id: `${label}-member-${key}`, organizationId: teamId, userId, role: "owner" });
  const [brand] = await db.insert(schema.brands).values({ teamId, createdBy: userId, name: `Marca ${key}` }).returning({ id: schema.brands.id });
  if (credits > 0) await grant(db, { teamId, source: "admin", amountHundredths: credits * HUNDREDTHS, ref: `load:${teamId}` });
  return { teamId, userId, brandId: brand!.id };
}
