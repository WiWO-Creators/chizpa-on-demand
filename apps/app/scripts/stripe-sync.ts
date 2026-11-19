/**
 * Crea en Stripe los productos y precios del catálogo y guarda sus ids.
 *
 * Uso: `DATABASE_URL=… STRIPE_SECRET_KEY=… npm run stripe:sync -w @chizpa/app -- [--apply] [--live]`
 * Sin `--apply` solo lista lo que haría. Con una clave `sk_live_` exige además `--live`.
 */
import Stripe from "stripe";
import { createDb } from "@chizpa/db";
import { syncCatalog } from "../src/lib/billing/catalog-sync";

/**
 * Lee una variable obligatoria del entorno.
 * @param name Nombre.
 * @throws Error si falta.
 */
function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Falta ${name}`);
  return value;
}

async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2));
  const apply = args.has("--apply");
  const key = required("STRIPE_SECRET_KEY");
  if (key.startsWith("sk_live_") && apply && !args.has("--live")) {
    throw new Error("Clave de producción: agrega --live para confirmar.");
  }
  const db = createDb(required("DATABASE_URL"));
  try {
    const actions = await syncCatalog({ db, stripe: new Stripe(key, { maxNetworkRetries: 2 }) }, apply);
    for (const action of actions) console.info(`${action.result.padEnd(8)} ${action.lookupKey} ${action.priceId ?? ""}`);
    if (!apply) console.info("Dry-run: usa --apply para crear lo pendiente.");
  } finally {
    await db.$client.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
