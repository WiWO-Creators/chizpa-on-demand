/**
 * Configuración de las pruebas de carga y de backup. Lee las credenciales de
 * los `.env.local` de `apps/agent` y `apps/worker` sin imprimirlas ni copiarlas,
 * y apunta todo a recursos aislados (base `chizpa_load`, base Redis 7, bucket
 * `chizpa-load`) para no tocar los datos de desarrollo.
 */
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
export const RESULTS_DIR = join(REPO_ROOT, "scripts/load/results");

const LOAD_DB_NAME = process.env.LOAD_DB_NAME ?? "chizpa_load";
const LOAD_REDIS_DB = process.env.LOAD_REDIS_DB ?? "7";
const LOAD_BUCKET = process.env.LOAD_S3_BUCKET ?? "chizpa-load";

export interface LoadConfig {
  /** Conexión a la base de mantenimiento (`postgres`), para crear/borrar la de pruebas. */
  adminDbUrl: string;
  /** Conexión a la base aislada de pruebas. */
  dbUrl: string;
  redisUrl: string;
  s3: { endpoint: string; region: string; bucket: string; accessKeyId?: string; secretAccessKey?: string };
  /** Secreto efímero del JWT del agente: solo vive en esta ejecución. */
  jwtSecret: string;
}

/**
 * Lee un `.env.local` como objeto.
 * @param path Ruta del archivo.
 * @throws Error si no existe (falta correr `scripts/dev-services.sh up` y configurar el entorno).
 */
function readEnvFile(path: string): Record<string, string> {
  if (!existsSync(path)) throw new Error(`Falta ${path}`);
  return parseEnv(readFileSync(path, "utf8")) as Record<string, string>;
}

/**
 * Cambia el nombre de base de una URL de Postgres.
 * @param url URL original.
 * @param name Nombre de la base destino.
 */
export function withDatabase(url: string, name: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${name}`;
  return parsed.toString();
}

/**
 * Construye la configuración aislada a partir del entorno local.
 * @throws Error si faltan variables de conexión.
 */
export function loadConfig(): LoadConfig {
  const agent = readEnvFile(join(REPO_ROOT, "apps/agent/.env.local"));
  const required = ["DATABASE_URL", "REDIS_URL", "S3_ENDPOINT"] as const;
  for (const key of required) if (!agent[key]) throw new Error(`apps/agent/.env.local no define ${key}`);
  const redis = new URL(agent.REDIS_URL!);
  redis.pathname = `/${LOAD_REDIS_DB}`;
  return {
    adminDbUrl: withDatabase(agent.DATABASE_URL!, "postgres"),
    dbUrl: withDatabase(agent.DATABASE_URL!, LOAD_DB_NAME),
    redisUrl: redis.toString(),
    s3: {
      endpoint: agent.S3_ENDPOINT!,
      region: agent.S3_REGION ?? "auto",
      bucket: LOAD_BUCKET,
      accessKeyId: agent.S3_ACCESS_KEY_ID,
      secretAccessKey: agent.S3_SECRET_ACCESS_KEY,
    },
    jwtSecret: randomBytes(32).toString("hex"),
  };
}

/** Nombre de la base aislada, para mensajes y para los scripts de backup. */
export const loadDatabaseName = (): string => LOAD_DB_NAME;
