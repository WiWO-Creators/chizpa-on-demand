/**
 * Sincroniza el catálogo de la base (planes, precios y top-ups) con productos
 * y precios de Stripe. Idempotente: cada precio se identifica por `lookup_key`
 * y solo se crea si no existe; luego se guarda su id en la base.
 */
import { eq } from "drizzle-orm";
import type Stripe from "stripe";
import { schema, type Database } from "@chizpa/db";

const { planPrices, plans, topupProducts } = schema;

type Cadence = "month" | "quarter" | "semester" | "year";

const RECURRING: Record<Cadence, { interval: "month" | "year"; interval_count: number }> = {
  month: { interval: "month", interval_count: 1 },
  quarter: { interval: "month", interval_count: 3 },
  semester: { interval: "month", interval_count: 6 },
  year: { interval: "year", interval_count: 1 },
};

/** Marca de los objetos de Stripe creados por la plataforma. */
const APP = "platform";

export interface SyncAction {
  kind: "plan" | "topup";
  lookupKey: string;
  /** `linked` ya existía en Stripe; `created` se creó ahora; `pending` es dry-run. */
  result: "linked" | "created" | "pending";
  priceId?: string;
}

/**
 * Clave estable de un precio de plan. Incluye el monto: cambiar el precio en
 * la base crea un precio nuevo en Stripe (los existentes son inmutables).
 * @param code Código del plan.
 * @param cadence Cadencia.
 * @param amountMinor Precio por periodo en unidades menores.
 * @param currency Moneda ISO en minúsculas.
 */
export function planLookupKey(code: string, cadence: string, amountMinor: number, currency: string): string {
  return `chizpa_plan_${code}_${cadence}_${amountMinor}_${currency}`;
}

/**
 * Clave estable de un paquete de créditos.
 * @param credits Créditos del paquete.
 * @param amountMinor Precio en unidades menores.
 * @param currency Moneda.
 */
export function topupLookupKey(credits: number, amountMinor: number, currency: string): string {
  return `chizpa_topup_${credits}_${amountMinor}_${currency}`;
}

/**
 * Intervalo de cobro de Stripe para una cadencia.
 * @param cadence Cadencia del plan.
 * @throws Error si la cadencia no es conocida.
 */
export function recurringFor(cadence: string) {
  const recurring = RECURRING[cadence as Cadence];
  if (!recurring) throw new Error(`Cadencia desconocida: ${cadence}`);
  return recurring;
}

/**
 * Busca precios existentes por `lookup_key`.
 * @param stripe Cliente.
 * @param keys Claves buscadas.
 * @returns Mapa clave → id de precio.
 */
async function existingPrices(stripe: Stripe, keys: string[]): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  for (let index = 0; index < keys.length; index += 10) {
    const page = await stripe.prices.list({ lookup_keys: keys.slice(index, index + 10), active: true, limit: 10 });
    for (const price of page.data) if (price.lookup_key) found.set(price.lookup_key, price.id);
  }
  return found;
}

interface PendingPrice {
  kind: SyncAction["kind"];
  lookupKey: string;
  productName: string;
  productKey: string;
  amountMinor: number;
  currency: string;
  recurring?: { interval: "month" | "year"; interval_count: number };
  metadata: Record<string, string>;
  save: (priceId: string) => Promise<unknown>;
}

/**
 * Lista los precios del catálogo que deben existir en Stripe.
 * @param db Conexión.
 */
async function desiredPrices(db: Database): Promise<PendingPrice[]> {
  const rows = await db.select({ price: planPrices, plan: plans }).from(planPrices).innerJoin(plans, eq(plans.id, planPrices.planId));
  const topups = await db.select().from(topupProducts);
  const planItems = rows
    .filter(({ plan, price }) => plan.code !== "trial" && price.isActive && plan.isActive)
    .map(({ plan, price }) => ({
      kind: "plan" as const,
      lookupKey: planLookupKey(plan.code, price.cadence, price.amountMinor, price.currency),
      productName: `Chizpa ${plan.name}`,
      productKey: `plan_${plan.code}`,
      amountMinor: price.amountMinor,
      currency: price.currency,
      recurring: recurringFor(price.cadence),
      metadata: { app: APP, kind: "subscription", plan: plan.code, cadence: price.cadence },
      save: (priceId: string) => db.update(planPrices).set({ stripePriceId: priceId, updatedAt: new Date() }).where(eq(planPrices.id, price.id)),
    }));
  const topupItems = topups
    .filter((topup) => topup.isActive)
    .map((topup) => ({
      kind: "topup" as const,
      lookupKey: topupLookupKey(topup.credits, topup.amountMinor, topup.currency),
      productName: `Chizpa ${topup.credits} créditos`,
      productKey: `topup_${topup.credits}`,
      amountMinor: topup.amountMinor,
      currency: topup.currency,
      metadata: { app: APP, kind: "topup", credits: String(topup.credits) },
      save: (priceId: string) =>
        db.update(topupProducts).set({ stripePriceId: priceId, updatedAt: new Date() }).where(eq(topupProducts.id, topup.id)),
    }));
  return [...planItems, ...topupItems];
}

/**
 * Crea (si falta) el producto y el precio de un ítem del catálogo.
 * @param stripe Cliente.
 * @param item Precio deseado.
 * @returns Id del precio creado.
 */
async function createPrice(stripe: Stripe, item: PendingPrice): Promise<string> {
  const product = await stripe.products.create(
    { name: item.productName, metadata: { app: APP, key: item.productKey } },
    { idempotencyKey: `chizpa-product-${item.lookupKey}` },
  );
  const price = await stripe.prices.create(
    {
      product: product.id,
      currency: item.currency,
      unit_amount: item.amountMinor,
      lookup_key: item.lookupKey,
      tax_behavior: "exclusive",
      metadata: item.metadata,
      ...(item.recurring ? { recurring: item.recurring } : {}),
    },
    { idempotencyKey: `chizpa-price-${item.lookupKey}` },
  );
  return price.id;
}

/**
 * Sincroniza el catálogo.
 * @param deps Base y cliente de Stripe.
 * @param apply Si es `false` solo informa lo que haría (no escribe en Stripe ni en la base).
 * @returns Acciones por precio.
 */
export async function syncCatalog({ db, stripe }: { db: Database; stripe: Stripe }, apply: boolean): Promise<SyncAction[]> {
  const items = await desiredPrices(db);
  const existing = await existingPrices(stripe, items.map((item) => item.lookupKey));
  const actions: SyncAction[] = [];
  for (const item of items) {
    const found = existing.get(item.lookupKey);
    if (!apply) {
      actions.push({ kind: item.kind, lookupKey: item.lookupKey, result: found ? "linked" : "pending", priceId: found });
      continue;
    }
    const priceId = found ?? (await createPrice(stripe, item));
    await item.save(priceId);
    actions.push({ kind: item.kind, lookupKey: item.lookupKey, result: found ? "linked" : "created", priceId });
  }
  return actions;
}
