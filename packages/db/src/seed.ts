/**
 * Siembra idempotente del catálogo (planes, precios, costos y top-ups).
 * Uso: `DATABASE_URL=… npm run seed -w @chizpa/db`.
 */
import { sql } from "drizzle-orm";
import { createDb, type Database } from "./client";
import { creditCosts, planPrices, plans, topupProducts } from "./schema/credits";
import { creditCostSeeds, planSeeds, topupSeeds } from "./seed-data";

/**
 * Inserta o actualiza los planes y sus precios.
 * @param db Conexión Drizzle.
 */
async function seedPlans(db: Database): Promise<void> {
  for (const { prices, ...plan } of planSeeds) {
    const [row] = await db
      .insert(plans)
      .values(plan)
      .onConflictDoUpdate({ target: plans.code, set: { ...plan, updatedAt: new Date() } })
      .returning({ id: plans.id });
    if (!row) throw new Error(`No se pudo sembrar el plan ${plan.code}`);
    for (const price of prices) {
      await db
        .insert(planPrices)
        .values({ planId: row.id, ...price })
        .onConflictDoUpdate({
          target: [planPrices.planId, planPrices.cadence, planPrices.currency],
          set: { amountMinor: price.amountMinor, updatedAt: new Date() },
        });
    }
  }
}

/**
 * Inserta o actualiza los costos por operación.
 * @param db Conexión Drizzle.
 */
async function seedCreditCosts(db: Database): Promise<void> {
  for (const cost of creditCostSeeds) {
    await db
      .insert(creditCosts)
      .values(cost)
      .onConflictDoUpdate({
        target: creditCosts.operation,
        set: { unit: cost.unit, cost: cost.cost, description: cost.description, updatedAt: new Date() },
      });
  }
}

/**
 * Crea los paquetes de top-up que todavía no existen (match por créditos y monto).
 * @param db Conexión Drizzle.
 */
async function seedTopups(db: Database): Promise<void> {
  for (const topup of topupSeeds) {
    const existing = await db.execute(
      sql`select 1 from ${topupProducts} where ${topupProducts.credits} = ${topup.credits} and ${topupProducts.amountMinor} = ${topup.amountMinor}`,
    );
    if (existing.length === 0) await db.insert(topupProducts).values(topup);
  }
}

/**
 * Ejecuta la siembra completa contra la base indicada.
 * @param url Cadena de conexión Postgres.
 */
export async function seed(url: string): Promise<void> {
  const db = createDb(url, { max: 1 });
  try {
    await seedPlans(db);
    await seedCreditCosts(db);
    await seedTopups(db);
  } finally {
    await db.$client.end();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL es obligatoria para sembrar");
  await seed(url);
}
