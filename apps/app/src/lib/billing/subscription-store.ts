import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { HUNDREDTHS, type UpgradeCreditPlan, grant, grantPlanAllotment, planAllotmentAt } from "@chizpa/credits";
import { type Database, createDb, schema } from "@chizpa/db";
import { db } from "../db";
import { env } from "../env";
import type { SubscriptionStore } from "./subscription-actions";
import { syncSubscription } from "./webhook";

const { invoices, planPrices, plans, subscriptions } = schema;

/** Conexiones del pool de locks (operaciones de billing simultáneas por proceso). */
const LOCK_POOL_SIZE = 5;

/**
 * Otorga la diferencia mensual de un upgrade dentro del mismo periodo.
 * @param teamId Equipo.
 * @param credits Créditos a otorgar.
 * @param ref Referencia idempotente del grant.
 */
async function grantDifference(teamId: string, credits: number, ref: string): Promise<void> {
  const [row] = await db
    .select({ subscription: subscriptions, plan: plans })
    .from(subscriptions)
    .innerJoin(plans, eq(plans.id, subscriptions.planId))
    .where(eq(subscriptions.teamId, teamId));
  if (!row?.subscription.currentPeriodStart || !row.subscription.currentPeriodEnd) return;
  const { currentPeriodStart, currentPeriodEnd } = row.subscription;
  const now = new Date();
  const allotment = planAllotmentAt(currentPeriodStart, currentPeriodEnd, now, row.plan.rollover);
  await grant(db, {
    teamId,
    source: "plan",
    amountHundredths: credits * HUNDREDTHS,
    ref,
    expiresAt: allotment?.expiresAt ?? currentPeriodEnd,
    note: `${row.plan.name} · mejora de plan`,
  });
}

const globalForLock = globalThis as unknown as { chizpaBillingLockDb?: Database };

/**
 * Pool aparte solo para los locks por equipo. Quien espera un lock retiene su
 * conexión, así que compartir el pool principal bloquearía las consultas de la
 * operación que sostiene el lock.
 */
function lockDb(): Database {
  globalForLock.chizpaBillingLockDb ??= createDb(env().DATABASE_URL, { max: LOCK_POOL_SIZE });
  return globalForLock.chizpaBillingLockDb;
}

/** Acceso a la base de las acciones de suscripción (Drizzle). */
export function subscriptionStore(): SubscriptionStore {
  return {
    async current(teamId) {
      const [row] = await db
        .select({ subscription: subscriptions, plan: plans })
        .from(subscriptions)
        .innerJoin(plans, eq(plans.id, subscriptions.planId))
        .where(eq(subscriptions.teamId, teamId));
      if (!row) return null;
      const { subscription, plan } = row;
      return {
        stripeSubscriptionId: subscription.stripeSubscriptionId,
        status: subscription.status,
        cadence: subscription.cadence,
        extraRecurringCredits: subscription.extraRecurringCredits,
        currentPeriodStart: subscription.currentPeriodStart,
        currentPeriodEnd: subscription.currentPeriodEnd,
        paidPeriodStart: subscription.paidPeriodStart,
        plan: { id: plan.id, code: plan.code, tier: plan.tier, monthlyCredits: plan.monthlyCredits },
      };
    },

    async priceFor(code, cadence) {
      const [row] = await db
        .select({ plan: plans, stripePriceId: planPrices.stripePriceId })
        .from(planPrices)
        .innerJoin(plans, eq(plans.id, planPrices.planId))
        .where(and(eq(plans.code, code), eq(planPrices.cadence, cadence), eq(planPrices.isActive, true), eq(plans.isActive, true)));
      if (!row?.stripePriceId) return null;
      const { plan } = row;
      return { planId: plan.id, code: plan.code, tier: plan.tier, monthlyCredits: plan.monthlyCredits, cadence, stripePriceId: row.stripePriceId };
    },

    async setPending(teamId, target, scheduleId) {
      await db
        .update(subscriptions)
        .set({
          pendingPlanId: target?.planId ?? null,
          pendingCadence: target?.cadence ?? null,
          pendingScheduleId: target ? (scheduleId ?? null) : null,
          updatedAt: new Date(),
        })
        .where(eq(subscriptions.teamId, teamId));
    },

    async withTeamLock(teamId, operation) {
      return lockDb().transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`billing:${teamId}`}))`);
        return operation();
      });
    },

    sync: (subscription) => syncSubscription(db, subscription),

    async grantUpgrade(teamId, plan: UpgradeCreditPlan, ref) {
      if (plan.kind === "none") return;
      if (plan.kind === "difference") return grantDifference(teamId, plan.credits, ref);
      // El tramo completo solo se otorga tras un cobro que reinició el periodo: ese periodo queda pagado.
      const [updated] = await db
        .update(subscriptions)
        .set({ paidPeriodStart: sql`${subscriptions.currentPeriodStart}`, updatedAt: new Date() })
        .where(eq(subscriptions.teamId, teamId))
        .returning();
      if (updated) await grantPlanAllotment(db, updated);
    },

    async invoice(teamId, invoiceId) {
      const [row] = await db
        .select({ stripeInvoiceId: invoices.stripeInvoiceId, status: invoices.status, hostedUrl: invoices.hostedUrl })
        .from(invoices)
        .where(and(eq(invoices.id, invoiceId), eq(invoices.teamId, teamId)));
      return row ?? null;
    },
  };
}
