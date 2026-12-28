import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import type { Database } from "@chizpa/db";
import { schema } from "@chizpa/db";
import { HUNDREDTHS } from "./amounts";
import { grant } from "./ledger";
import { planAllotmentAt } from "./policy";

const { plans, subscriptions } = schema;
type Subscription = typeof subscriptions.$inferSelect;

/** Estados que siguen recibiendo créditos del plan. */
const GRANTING_STATUSES = ["active", "trialing", "past_due"] as const;

/**
 * Condición SQL de las suscripciones que pueden recibir créditos: no están
 * pausadas y el periodo en curso está pagado (o es de prueba). Una pausa anula
 * la factura de renovación, así que al reanudar el periodo queda sin pagar.
 */
export const grantableSubscriptionSql = sql`${subscriptions.pausedAt} is null and (${subscriptions.status} = 'trialing' or ${subscriptions.paidPeriodStart} is not distinct from ${subscriptions.currentPeriodStart})`;

/**
 * Si la suscripción puede recibir créditos hoy: sin pausa y con el periodo en
 * curso pagado (las pruebas no se cobran). Espejo en JS de `grantableSubscriptionSql`.
 * @param subscription Fila de la suscripción.
 */
export function canReceiveCredits(subscription: Pick<Subscription, "status" | "pausedAt" | "paidPeriodStart" | "currentPeriodStart">): boolean {
  if (subscription.pausedAt) return false;
  return subscription.status === "trialing" || subscription.paidPeriodStart?.getTime() === subscription.currentPeriodStart?.getTime();
}

/**
 * Otorga el tramo mensual del plan vigente en `now` (créditos del plan más los
 * recurrentes extra). Idempotente por suscripción, periodo y mes. No otorga si
 * la suscripción está pausada o el periodo en curso no está pagado.
 * @param db Cliente.
 * @param subscription Fila sincronizada desde Stripe.
 * @param now Instante evaluado.
 * @returns true si se creó un grant nuevo.
 */
export async function grantPlanAllotment(db: Database, subscription: Subscription, now = new Date()): Promise<boolean> {
  const { currentPeriodStart, currentPeriodEnd } = subscription;
  if (!currentPeriodStart || !currentPeriodEnd) return false;
  if (!(GRANTING_STATUSES as readonly string[]).includes(subscription.status)) return false;
  if (!canReceiveCredits(subscription)) return false;
  const [plan] = await db.select().from(plans).where(eq(plans.id, subscription.planId));
  if (!plan) return false;
  const allotment = planAllotmentAt(currentPeriodStart, currentPeriodEnd, now, plan.rollover);
  if (!allotment) return false;
  const credits = plan.monthlyCredits + subscription.extraRecurringCredits;
  if (credits <= 0) return false;
  const key = subscription.stripeSubscriptionId ?? subscription.id;
  const { created } = await grant(db, {
    teamId: subscription.teamId,
    source: "plan",
    amountHundredths: credits * HUNDREDTHS,
    ref: `plan:${key}:${currentPeriodStart.toISOString()}:${allotment.monthIndex}`,
    expiresAt: allotment.expiresAt,
    note: `${plan.name} · mes ${allotment.monthIndex + 1}`,
  });
  return created;
}

/**
 * Recorre las suscripciones vigentes y otorga los tramos que correspondan
 * (planes trimestrales, semestrales y anuales reciben créditos cada mes).
 * @param db Cliente.
 * @param now Instante evaluado.
 * @returns Cantidad de grants creados.
 */
export async function grantDuePlanCredits(db: Database, now = new Date()): Promise<number> {
  const rows = await db
    .select()
    .from(subscriptions)
    .where(and(inArray(subscriptions.status, [...GRANTING_STATUSES]), isNotNull(subscriptions.currentPeriodStart)));
  let created = 0;
  for (const row of rows) if (await grantPlanAllotment(db, row, now)) created += 1;
  return created;
}
