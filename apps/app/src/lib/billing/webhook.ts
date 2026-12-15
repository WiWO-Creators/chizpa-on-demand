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
    case "subscription_schedule.released":
    case "subscription_schedule.canceled":
    case "subscription_schedule.completed":
      return clearPendingChange(deps.db, event.data.object);
    case "invoice.paid":
      return onInvoicePaid(deps, event.data.object);
    case "invoice.payment_failed":
      return onInvoiceFailed(deps, event.data.object);
    case "invoice.finalized":
    case "invoice.voided":
    case "invoice.marked_uncollectible":
      return onInvoiceChanged(deps.db, event.data.object);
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
 * Sincroniza la suscripción de Stripe con la tabla `subscriptions`. Es
 * idempotente: repetirla con el mismo estado de Stripe deja la misma fila.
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
  const [existing] = await db.select().from(subscriptions).where(eq(subscriptions.teamId, teamId));
  const planItem = items.find((item) => item.price.id === price.stripePriceId);
  const extra = items.find((item) => item.price.metadata.kind === "extra_credits");
  const periodEnd = toDate(planItem?.current_period_end);
  const appliedPending = existing?.pendingPlanId === price.planId && existing.pendingCadence === price.cadence;
  const values = {
    teamId,
    planId: price.planId,
    cadence: price.cadence,
    status: mapStatus(subscription),
    stripeSubscriptionId: subscription.id,
    currentPeriodStart: toDate(planItem?.current_period_start),
    currentPeriodEnd: periodEnd,
    cancelAt: toDate(subscription.cancel_at) ?? (subscription.cancel_at_period_end ? periodEnd : null),
    pausedAt: subscription.pause_collection ? (existing?.pausedAt ?? new Date()) : null,
    extraRecurringCredits: extra?.quantity ?? 0,
    ...(appliedPending ? { pendingPlanId: null, pendingCadence: null, pendingScheduleId: null } : {}),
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
 * Inicio del periodo de suscripción que cobra una factura: el de su línea de plan
 * (las líneas de prorrateo se ignoran). Para el pago de un periodo, este dato manda
 * sobre el periodo vivo de la suscripción, que puede haber avanzado.
 * @param invoice Factura de Stripe.
 * @returns Inicio del periodo, o null si la factura no trae líneas con periodo.
 */
export function invoicePeriodStart(invoice: Stripe.Invoice): Date | null {
  const lines = invoice.lines?.data ?? [];
  const line = lines.find((candidate) => candidate.period?.start && !candidate.parent?.subscription_item_details?.proration);
  return toDate(line?.period.start);
}

/**
 * Avance de estado de una factura. Stripe no garantiza el orden de entrega:
 * un `invoice.finalized` tardío no puede revertir una factura ya pagada.
 */
const INVOICE_STATUS_RANK: Record<string, number> = { open: 1, uncollectible: 2, void: 3, paid: 3 };

/**
 * Orden de un estado de factura (desconocidos, 0).
 * @param status Estado de Stripe.
 */
export function invoiceStatusRank(status: string): number {
  return INVOICE_STATUS_RANK[status] ?? 0;
}

/** SQL que ordena el estado guardado igual que `invoiceStatusRank`. */
const storedStatusRank = sql.raw(
  `case "invoices"."status" ${Object.entries(INVOICE_STATUS_RANK)
    .map(([status, rank]) => `when '${status}' then ${rank}`)
    .join(" ")} else 0 end`,
);

/**
 * Guarda la factura para el historial del equipo. Ignora borradores y nunca
 * retrocede el estado de una factura.
 * @param db Cliente.
 * @param teamId Equipo.
 * @param invoice Factura de Stripe.
 */
async function upsertInvoice(db: Database, teamId: string, invoice: Stripe.Invoice): Promise<void> {
  if (!invoice.id || invoice.status === "draft") return;
  const status = invoice.status ?? "paid";
  const values = {
    teamId,
    stripeInvoiceId: invoice.id,
    number: invoice.number,
    amountMinor: status === "paid" ? invoice.amount_paid : invoice.amount_due,
    currency: invoice.currency,
    status,
    pdfUrl: invoice.invoice_pdf ?? null,
    hostedUrl: invoice.hosted_invoice_url ?? null,
    issuedAt: new Date(invoice.created * 1000),
    updatedAt: new Date(),
  };
  await db
    .insert(invoices)
    .values(values)
    .onConflictDoUpdate({ target: invoices.stripeInvoiceId, set: values, setWhere: sql`${storedStatusRank} <= ${invoiceStatusRank(status)}` });
}

/**
 * Factura finalizada, anulada o incobrable: actualiza el historial.
 * @param db Cliente.
 * @param invoice Factura.
 */
async function onInvoiceChanged(db: Database, invoice: Stripe.Invoice): Promise<void> {
  const teamId = await teamForCustomer(db, invoice.customer);
  if (teamId) await upsertInvoice(db, teamId, invoice);
}

/**
 * Un cambio de plan agendado terminó (se aplicó, se canceló o se liberó). Solo
 * limpia el cambio guardado si lo creó este schedule: el aviso tardío de un
 * schedule viejo no puede borrar el downgrade nuevo.
 * @param db Cliente.
 * @param schedule Schedule de Stripe.
 */
async function clearPendingChange(db: Database, schedule: Stripe.SubscriptionSchedule): Promise<void> {
  const ref = schedule.subscription ?? schedule.released_subscription;
  const subscriptionId = typeof ref === "string" ? ref : ref?.id;
  if (!subscriptionId) return;
  await db
    .update(subscriptions)
    .set({ pendingPlanId: null, pendingCadence: null, pendingScheduleId: null, updatedAt: new Date() })
    .where(and(eq(subscriptions.stripeSubscriptionId, subscriptionId), eq(subscriptions.pendingScheduleId, schedule.id)));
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
  const synced = await syncSubscription(deps.db, await deps.stripe.subscriptions.retrieve(subscriptionId));
  const paidPeriodStart = invoicePeriodStart(invoice);
  if (synced && paidPeriodStart && PERIOD_REASONS.has(invoice.billing_reason ?? "")) {
    // Se marca el periodo que la factura cobró (no el vivo) y nunca hacia atrás: una factura vieja
    // entregada tarde no pisa un periodo posterior, y el grant solo procede si el vivo es el pagado.
    const [row] = await deps.db
      .update(subscriptions)
      .set({ paidPeriodStart: sql`greatest(${subscriptions.paidPeriodStart}, ${paidPeriodStart.toISOString()}::timestamptz)`, updatedAt: new Date() })
      .where(eq(subscriptions.id, synced.id))
      .returning();
    if (row) await grantPlanAllotment(deps.db, row, row.currentPeriodStart ?? new Date());
  }
  if (invoice.amount_paid > 0) await rewardReferral(deps.db, teamId);
}

/**
 * Pago fallido: deja la factura abierta en el historial (se puede reintentar) y
 * refleja `past_due` (el acceso se recorta tras la gracia).
 * @param deps Dependencias.
 * @param invoice Factura.
 */
async function onInvoiceFailed(deps: BillingDeps, invoice: Stripe.Invoice): Promise<void> {
  await onInvoiceChanged(deps.db, invoice);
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
