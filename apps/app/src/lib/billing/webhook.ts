/**
 * Procesamiento de eventos de Stripe de la plataforma. Sin `server-only` para
 * poder probarlo con una base real y un Stripe falso.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import type Stripe from "stripe";
import { HUNDREDTHS, adjust, balanceOf, billingPolicy, grant, grantPlanAllotment } from "@chizpa/credits";
import type { Database } from "@chizpa/db";
import { schema } from "@chizpa/db";

const { creditGrants, creditTransactions, invoices, organization, planPrices, referrals, stripeEvents, subscriptions } = schema;
type SubscriptionStatus = (typeof subscriptions.$inferSelect)["status"];

export interface BillingDeps {
  db: Database;
  stripe: Pick<Stripe, "subscriptions">;
}

const DAY_MS = 86_400_000;
/** Motivos de factura que abren un periodo con créditos nuevos. */
const PERIOD_REASONS = new Set(["subscription_create", "subscription_cycle"]);

/**
 * Registra el evento; devuelve false si ya se había procesado.
 * @param db Cliente.
 * @param event Evento verificado.
 */
export async function claimEvent(db: Database, event: Stripe.Event): Promise<boolean> {
  const object = event.data.object as { id?: string };
  const [row] = await db
    .insert(stripeEvents)
    .values({ id: event.id, type: event.type, objectId: object.id ?? null })
    .onConflictDoNothing()
    .returning({ id: stripeEvents.id });
  return Boolean(row);
}

/**
 * Libera el registro de un evento que falló para que Stripe lo reintente.
 * @param db Cliente.
 * @param eventId Evento.
 */
export async function unclaimEvent(db: Database, eventId: string): Promise<void> {
  await db.delete(stripeEvents).where(eq(stripeEvents.id, eventId));
}

/**
 * Despacha un evento verificado. Los eventos del sitio (u otros) se ignoran.
 * @param deps Base y cliente de Stripe.
 * @param event Evento.
 */
export async function handleStripeEvent(deps: BillingDeps, event: Stripe.Event): Promise<void> {
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
      return onCheckoutCompleted(deps, event.data.object);
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
    case "customer.subscription.paused":
    case "customer.subscription.resumed":
      await syncSubscription(deps.db, event.data.object);
      return;
    case "invoice.paid":
      return onInvoicePaid(deps, event.data.object);
    case "invoice.payment_failed":
      return onInvoiceFailed(deps, event.data.object);
    case "charge.refunded":
      return onChargeRefunded(deps.db, event.data.object);
    default:
      return;
  }
}

/**
 * Equipo dueño de un customer de Stripe.
 * @param db Cliente.
 * @param customer ID o customer expandido.
 */
async function teamForCustomer(db: Database, customer: string | { id: string } | null): Promise<string | null> {
  if (!customer) return null;
  const customerId = typeof customer === "string" ? customer : customer.id;
  const [row] = await db.select({ id: organization.id }).from(organization).where(eq(organization.stripeCustomerId, customerId));
  return row?.id ?? null;
}

/** Normaliza el estado de Stripe al de la plataforma. */
function mapStatus(subscription: Stripe.Subscription): SubscriptionStatus {
  if (subscription.pause_collection || subscription.status === "paused") return "paused";
  switch (subscription.status) {
    case "active":
      return "active";
    case "trialing":
      return "trialing";
    case "past_due":
    case "unpaid":
      return "past_due";
    case "incomplete":
      return "incomplete";
    default:
      return "canceled";
  }
}

const toDate = (seconds: number | null | undefined) => (seconds ? new Date(seconds * 1000) : null);

/**
 * Sincroniza la suscripción de Stripe con la tabla `subscriptions`.
 * @param db Cliente.
 * @param subscription Suscripción de Stripe.
 * @returns La fila resultante, o null si no pertenece a la plataforma.
 */
export async function syncSubscription(db: Database, subscription: Stripe.Subscription) {
  const teamId = subscription.metadata.teamId ?? (await teamForCustomer(db, subscription.customer));
  if (!teamId) return null;
  const items = subscription.items.data;
  const priceIds = items.map((item) => item.price.id);
  const [price] = priceIds.length ? await db.select().from(planPrices).where(inArray(planPrices.stripePriceId, priceIds)) : [];
  if (!price) return null;
  const planItem = items.find((item) => item.price.id === price.stripePriceId);
  const extra = items.find((item) => item.price.metadata.kind === "extra_credits");
  const values = {
    teamId,
    planId: price.planId,
    cadence: price.cadence,
    status: mapStatus(subscription),
    stripeSubscriptionId: subscription.id,
    currentPeriodStart: toDate(planItem?.current_period_start),
    currentPeriodEnd: toDate(planItem?.current_period_end),
    cancelAt: toDate(subscription.cancel_at),
    pausedAt: subscription.pause_collection ? new Date() : null,
    extraRecurringCredits: extra?.quantity ?? 0,
    updatedAt: new Date(),
  };
  const [row] = await db
    .insert(subscriptions)
    .values(values)
    .onConflictDoUpdate({ target: subscriptions.teamId, set: values })
    .returning();
  return row ?? null;
}

/**
 * Checkout completado: top-up pagado o alta de suscripción.
 * @param deps Dependencias.
 * @param session Sesión de checkout.
 */
async function onCheckoutCompleted(deps: BillingDeps, session: Stripe.Checkout.Session): Promise<void> {
  if (session.metadata?.app !== "platform") return;
  const teamId = session.client_reference_id ?? session.metadata.teamId;
  if (!teamId) return;
  if (session.mode === "subscription" && session.subscription) {
    const id = typeof session.subscription === "string" ? session.subscription : session.subscription.id;
    await syncSubscription(deps.db, await deps.stripe.subscriptions.retrieve(id));
    return;
  }
  if (session.mode !== "payment" || session.metadata.kind !== "topup" || session.payment_status !== "paid") return;
  const credits = Number(session.metadata.credits);
  if (!Number.isInteger(credits) || credits <= 0) throw new Error(`Top-up sin créditos válidos: ${session.id}`);
  const paymentIntent = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id;
  await grant(deps.db, {
    teamId,
    source: "topup",
    amountHundredths: credits * HUNDREDTHS,
    ref: `stripe:topup:${paymentIntent ?? session.id}`,
    expiresAt: new Date(Date.now() + billingPolicy.topupExpiresAfterDays * DAY_MS),
    note: `Top-up ${credits}`,
  });
}

/** ID de la suscripción a la que pertenece una factura. */
function invoiceSubscriptionId(invoice: Stripe.Invoice): string | null {
  const ref = invoice.parent?.subscription_details?.subscription;
  if (!ref) return null;
  return typeof ref === "string" ? ref : ref.id;
}

/**
 * Guarda la factura para el historial del equipo.
 * @param db Cliente.
 * @param teamId Equipo.
 * @param invoice Factura de Stripe.
 */
async function upsertInvoice(db: Database, teamId: string, invoice: Stripe.Invoice): Promise<void> {
  if (!invoice.id) return;
  const values = {
    teamId,
    stripeInvoiceId: invoice.id,
    number: invoice.number,
    amountMinor: invoice.amount_paid,
    currency: invoice.currency,
    status: invoice.status ?? "paid",
    pdfUrl: invoice.invoice_pdf ?? null,
    hostedUrl: invoice.hosted_invoice_url ?? null,
    issuedAt: new Date(invoice.created * 1000),
    updatedAt: new Date(),
  };
  await db.insert(invoices).values(values).onConflictDoUpdate({ target: invoices.stripeInvoiceId, set: values });
}

/**
 * Factura pagada: historial, créditos del periodo y premio de referido.
 * @param deps Dependencias.
 * @param invoice Factura.
 */
async function onInvoicePaid(deps: BillingDeps, invoice: Stripe.Invoice): Promise<void> {
  const teamId = await teamForCustomer(deps.db, invoice.customer);
  if (!teamId) return;
  await upsertInvoice(deps.db, teamId, invoice);
  const subscriptionId = invoiceSubscriptionId(invoice);
  if (!subscriptionId) return;
  const row = await syncSubscription(deps.db, await deps.stripe.subscriptions.retrieve(subscriptionId));
  if (row && PERIOD_REASONS.has(invoice.billing_reason ?? "")) {
    await grantPlanAllotment(deps.db, row, row.currentPeriodStart ?? new Date());
  }
  if (invoice.amount_paid > 0) await rewardReferral(deps.db, teamId);
}

/**
 * Pago fallido: refleja `past_due` (el acceso se recorta tras la gracia).
 * @param deps Dependencias.
 * @param invoice Factura.
 */
async function onInvoiceFailed(deps: BillingDeps, invoice: Stripe.Invoice): Promise<void> {
  const subscriptionId = invoiceSubscriptionId(invoice);
  if (!subscriptionId) return;
  await syncSubscription(deps.db, await deps.stripe.subscriptions.retrieve(subscriptionId));
}

/**
 * Primer pago de un equipo referido: créditos para ambos lados.
 * @param db Cliente.
 * @param referredTeamId Equipo que pagó.
 */
async function rewardReferral(db: Database, referredTeamId: string): Promise<void> {
  const [referral] = await db
    .update(referrals)
    .set({ status: "rewarded", rewardedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(referrals.referredTeamId, referredTeamId), eq(referrals.status, "pending")))
    .returning();
  if (!referral) return;
  const expiresAt = new Date(Date.now() + billingPolicy.referralExpiresAfterDays * DAY_MS);
  const amountHundredths = billingPolicy.referralRewardCredits * HUNDREDTHS;
  for (const [teamId, side] of [
    [referral.referrerTeamId, "referrer"],
    [referral.referredTeamId, "referred"],
  ] as const) {
    await grant(db, { teamId, source: "referral", amountHundredths, ref: `referral:${referral.id}:${side}`, expiresAt });
  }
}

/**
 * Reembolso de un top-up: descuenta la parte proporcional que siga disponible.
 * @param db Cliente.
 * @param charge Cargo reembolsado.
 */
async function onChargeRefunded(db: Database, charge: Stripe.Charge): Promise<void> {
  const paymentIntent = typeof charge.payment_intent === "string" ? charge.payment_intent : charge.payment_intent?.id;
  if (!paymentIntent || charge.amount <= 0) return;
  const [topup] = await db.select().from(creditGrants).where(eq(creditGrants.ref, `stripe:topup:${paymentIntent}`));
  if (!topup) return;
  const reason = `refund:${paymentIntent}`;
  // amount_refunded es acumulado: se descuenta solo lo que falte respecto de reembolsos previos.
  const [previous] = await db
    .select({ value: sql<string>`coalesce(-sum(${creditTransactions.amountHundredths}), 0)` })
    .from(creditTransactions)
    .where(and(eq(creditTransactions.teamId, topup.teamId), eq(creditTransactions.type, "adjust"), eq(creditTransactions.note, reason)));
  const target = Math.round((topup.grantedHundredths * charge.amount_refunded) / charge.amount);
  const { availableHundredths } = await balanceOf(db, topup.teamId);
  const amount = Math.min(target - Number(previous?.value ?? 0), availableHundredths);
  if (amount <= 0) return;
  await adjust(db, { teamId: topup.teamId, amountHundredths: -amount, reason, staffId: null });
}
