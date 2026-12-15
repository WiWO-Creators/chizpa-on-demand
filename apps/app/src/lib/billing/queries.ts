import "server-only";
import { and, asc, desc, eq, gt, lt, or, isNull } from "drizzle-orm";
import { type AccessState, billingPolicy, fromHundredths, teamAccessState as sharedTeamAccessState } from "@chizpa/credits";
import { schema } from "@chizpa/db";
import { db } from "../db";
import { env } from "../env";
import { billingSettings } from "./settings";

const { creditBalances, creditGrants, creditReservations, creditTransactions, invoices, planPrices, plans, subscriptions, topupProducts } =
  schema;

export const HISTORY_PAGE_SIZE = 50;

/**
 * Saldo, grants abiertos con vencimiento e historial paginado.
 * @param teamId Equipo.
 * @param before Cursor (`createdAt` ISO del último elemento visto).
 */
export async function creditsOverview(teamId: string, before?: Date) {
  const [balance] = await db.select().from(creditBalances).where(eq(creditBalances.teamId, teamId));
  const grants = await db
    .select({
      id: creditGrants.id,
      source: creditGrants.source,
      granted: creditGrants.grantedHundredths,
      remaining: creditGrants.remainingHundredths,
      expiresAt: creditGrants.expiresAt,
      createdAt: creditGrants.createdAt,
    })
    .from(creditGrants)
    .where(
      and(
        eq(creditGrants.teamId, teamId),
        gt(creditGrants.remainingHundredths, 0),
        or(isNull(creditGrants.expiresAt), gt(creditGrants.expiresAt, new Date())),
      ),
    )
    .orderBy(asc(creditGrants.expiresAt));
  const history = await db
    .select({
      id: creditTransactions.id,
      type: creditTransactions.type,
      amount: creditTransactions.amountHundredths,
      balanceAfter: creditTransactions.balanceAfterHundredths,
      note: creditTransactions.note,
      operation: creditReservations.operation,
      createdAt: creditTransactions.createdAt,
    })
    .from(creditTransactions)
    .leftJoin(creditReservations, eq(creditReservations.id, creditTransactions.reservationId))
    .where(and(eq(creditTransactions.teamId, teamId), before ? lt(creditTransactions.createdAt, before) : undefined))
    .orderBy(desc(creditTransactions.createdAt))
    .limit(HISTORY_PAGE_SIZE);

  return {
    available: fromHundredths(balance?.availableHundredths ?? 0),
    reserved: fromHundredths(balance?.reservedHundredths ?? 0),
    grants: grants.map((item) => ({ ...item, granted: fromHundredths(item.granted), remaining: fromHundredths(item.remaining) })),
    history: history.map((item) => ({ ...item, amount: fromHundredths(item.amount), balanceAfter: fromHundredths(item.balanceAfter) })),
    nextCursor: history.length === HISTORY_PAGE_SIZE ? history.at(-1)?.createdAt.toISOString() : undefined,
  };
}

export const INVOICES_PAGE_SIZE = 12;

/**
 * Página de facturas del equipo, de la más nueva a la más antigua.
 * @param teamId Equipo.
 * @param options `before`: `issuedAt` de la última factura vista; `limit`: tamaño de página.
 * @returns Facturas y el cursor de la página siguiente (si la hay).
 */
export async function invoicesPage(teamId: string, options: { before?: Date; limit?: number } = {}) {
  const limit = options.limit ?? INVOICES_PAGE_SIZE;
  const rows = await db
    .select({
      id: invoices.id,
      number: invoices.number,
      amountMinor: invoices.amountMinor,
      currency: invoices.currency,
      status: invoices.status,
      pdfUrl: invoices.pdfUrl,
      hostedUrl: invoices.hostedUrl,
      issuedAt: invoices.issuedAt,
    })
    .from(invoices)
    .where(and(eq(invoices.teamId, teamId), options.before ? lt(invoices.issuedAt, options.before) : undefined))
    .orderBy(desc(invoices.issuedAt))
    .limit(limit + 1);
  const items = rows.slice(0, limit);
  return { invoices: items, nextCursor: rows.length > limit ? items.at(-1)?.issuedAt.toISOString() : undefined };
}

/**
 * Suscripción del equipo con su plan, cambio agendado y las últimas facturas.
 * @param teamId Equipo.
 */
export async function subscriptionOverview(teamId: string) {
  const [row] = await db
    .select({ subscription: subscriptions, plan: plans })
    .from(subscriptions)
    .innerJoin(plans, eq(plans.id, subscriptions.planId))
    .where(eq(subscriptions.teamId, teamId));
  const { invoices: recent, nextCursor } = await invoicesPage(teamId);
  const stripeConfigured = Boolean(env().STRIPE_SECRET_KEY);
  if (!row) return { subscription: null, invoices: recent, nextCursor, stripeConfigured };
  const { subscription, plan } = row;
  const [pendingPlan] = subscription.pendingPlanId ? await db.select().from(plans).where(eq(plans.id, subscription.pendingPlanId)) : [];
  return {
    subscription: {
      plan: { code: plan.code, name: plan.name, monthlyCredits: plan.monthlyCredits },
      cadence: subscription.cadence,
      status: subscription.status,
      currentPeriodEnd: subscription.currentPeriodEnd,
      cancelAt: subscription.cancelAt,
      pausedAt: subscription.pausedAt,
      extraRecurringCredits: subscription.extraRecurringCredits,
      pending: pendingPlan && subscription.pendingCadence ? { plan: { code: pendingPlan.code, name: pendingPlan.name }, cadence: subscription.pendingCadence } : null,
    },
    invoices: recent,
    nextCursor,
    stripeConfigured,
  };
}

/**
 * Nivel de acceso del equipo según su suscripción.
 * @param teamId Equipo.
 * @returns Acceso completo o de solo lectura, con el estado y la fecha relevante.
 */
export function teamAccessState(teamId: string): Promise<AccessState> {
  return sharedTeamAccessState(db, teamId);
}

/**
 * Catálogo de planes (con precios por cadencia) y paquetes de créditos.
 */
export async function billingCatalog() {
  const planRows = await db.select().from(plans).where(eq(plans.isActive, true)).orderBy(asc(plans.tier));
  const priceRows = await db.select().from(planPrices).where(eq(planPrices.isActive, true));
  const topups = await db
    .select({ id: topupProducts.id, credits: topupProducts.credits, amountMinor: topupProducts.amountMinor, currency: topupProducts.currency })
    .from(topupProducts)
    .where(eq(topupProducts.isActive, true))
    .orderBy(asc(topupProducts.amountMinor));
  return {
    plans: planRows
      .filter((plan) => plan.code !== "trial")
      .map((plan) => ({
        code: plan.code,
        name: plan.name,
        tier: plan.tier,
        monthlyCredits: plan.monthlyCredits,
        dailyBonusCredits: plan.dailyBonusCredits,
        maxBrands: plan.maxBrands,
        maxMembers: plan.maxMembers,
        maxParallelJobs: plan.maxParallelJobs,
        features: plan.features,
        prices: priceRows
          .filter((price) => price.planId === plan.id)
          .map((price) => ({ cadence: price.cadence, amountMinor: price.amountMinor, currency: price.currency, available: Boolean(price.stripePriceId) })),
      })),
    topups,
    customTopup: billingSettings().topup,
    cadenceMonths: billingPolicy.cadenceMonths,
  };
}
