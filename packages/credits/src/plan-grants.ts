import { and, eq, inArray, isNotNull } from "drizzle-orm";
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
 * Otorga el tramo mensual del plan vigente en `now` (créditos del plan más los
 * recurrentes extra). Idempotente por suscripción, periodo y mes.
 * @param db Cliente.
 * @param subscription Fila sincronizada desde Stripe.
 * @param now Instante evaluado.
 * @returns true si se creó un grant nuevo.
 */
export async function grantPlanAllotment(db: Database, subscription: Subscription, now = new Date()): Promise<boolean> {
  const { currentPeriodStart, currentPeriodEnd } = subscription;
  if (!currentPeriodStart || !currentPeriodEnd) return false;
  if (!(GRANTING_STATUSES as readonly string[]).includes(subscription.status)) return false;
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
