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
  stripe: Pick<Stripe, "subscriptions" | "invoicePayments" | "disputes">;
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
      await syncSubscription(deps.db, await liveSubscription(deps, event.data.object));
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
      return onChargeRefunded(deps, event.data.object);
    case "charge.dispute.created":
    case "charge.dispute.updated":
    case "charge.dispute.closed":
    case "charge.dispute.funds_withdrawn":
    case "charge.dispute.funds_reinstated":
      return onDispute(deps, event.data.object);
    default:
      return;
  }
}

/**
 * Estado vigente de una suscripción. Stripe no garantiza el orden de entrega ni que un
 * reintento tardío traiga datos frescos: sincronizar el objeto del evento podría pisar
 * un estado más nuevo (p. ej. `past_due` después de un pago recuperado), así que se
 * relee de Stripe. Si la suscripción ya no existe se usa la del evento.
 * @param deps Dependencias.
 * @param fromEvent Suscripción tal como venía en el evento.
 * @throws Error de Stripe distinto de `resource_missing` (el webhook responde 500 y Stripe reintenta).
 */
async function liveSubscription(deps: BillingDeps, fromEvent: Stripe.Subscription): Promise<Stripe.Subscription> {
  try {
    return await deps.stripe.subscriptions.retrieve(fromEvent.id);
  } catch (error) {
    if ((error as { code?: string }).code === "resource_missing") return fromEvent;
    throw error;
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

/** Créditos otorgados por un cobro de Stripe (top-up o factura de periodo de suscripción). */
interface ChargeGrants {
  teamId: string;
  grantedHundredths: number;
  expiresAt: Date | null;
}

/** ID del PaymentIntent de un cobro o disputa. */
function paymentIntentId(ref: string | { id: string } | null | undefined): string | null {
  if (!ref) return null;
  return typeof ref === "string" ? ref : ref.id;
}

/** Suma de movimientos del ledger del equipo cuyo `note` es exactamente `note` o empieza por `prefix`. */
async function ledgerSum(db: Database, teamId: string, match: { note: string } | { prefix: string }): Promise<number> {
  const condition = "note" in match ? eq(creditTransactions.note, match.note) : sql`starts_with(${creditTransactions.note}, ${match.prefix})`;
  const [row] = await db
    .select({ value: sql<string>`coalesce(sum(${creditTransactions.amountHundredths}), 0)` })
    .from(creditTransactions)
    .where(and(eq(creditTransactions.teamId, teamId), condition));
  return Number(row?.value ?? 0);
}

/**
 * Créditos que otorgó el cobro con ese PaymentIntent: el grant del top-up, o los
 * grants del periodo que pagó una factura de suscripción (alta o renovación).
 * @param deps Dependencias.
 * @param paymentIntent PaymentIntent del cobro.
 * @returns Equipo y total otorgado, o null si el cobro no otorgó créditos.
 */
async function grantsOfCharge(deps: BillingDeps, paymentIntent: string): Promise<ChargeGrants | null> {
  const [topup] = await deps.db.select().from(creditGrants).where(eq(creditGrants.ref, `stripe:topup:${paymentIntent}`));
  if (topup) return { teamId: topup.teamId, grantedHundredths: topup.grantedHundredths, expiresAt: topup.expiresAt };
  const { data } = await deps.stripe.invoicePayments.list({
    payment: { type: "payment_intent", payment_intent: paymentIntent },
    expand: ["data.invoice"],
    limit: 1,
  });
  const invoice = data[0]?.invoice;
  if (!invoice || typeof invoice === "string" || invoice.deleted) return null;
  const subscriptionId = invoiceSubscriptionId(invoice);
  const periodStart = invoicePeriodStart(invoice);
  if (!subscriptionId || !periodStart || !PERIOD_REASONS.has(invoice.billing_reason ?? "")) return null;
  const teamId = await teamForCustomer(deps.db, invoice.customer);
  if (!teamId) return null;
  const rows = await deps.db
    .select()
    .from(creditGrants)
    .where(and(eq(creditGrants.teamId, teamId), sql`starts_with(${creditGrants.ref}, ${`plan:${subscriptionId}:${periodStart.toISOString()}:`})`));
  if (!rows.length) return null;
  const expiries = rows.map((row) => row.expiresAt);
  const expiresAt = expiries.some((value) => value === null) ? null : new Date(Math.max(...expiries.map((value) => value!.getTime())));
  return { teamId, grantedHundredths: rows.reduce((sum, row) => sum + row.grantedHundredths, 0), expiresAt };
}

/**
 * Créditos ya revertidos de un cobro por reembolsos y disputas (netos de restituciones).
 * @param db Cliente.
 * @param teamId Equipo.
 * @param paymentIntent PaymentIntent del cobro.
 */
async function revertedOfCharge(db: Database, teamId: string, paymentIntent: string): Promise<number> {
  const parts = await Promise.all([
    ledgerSum(db, teamId, { note: `refund:${paymentIntent}` }),
    ledgerSum(db, teamId, { prefix: `dispute:${paymentIntent}:` }),
    ledgerSum(db, teamId, { prefix: `dispute-won:${paymentIntent}:` }),
  ]);
  return -parts.reduce((sum, value) => sum + value, 0);
}

/**
 * Serializa las reversiones de un mismo cobro: dos eventos concurrentes (p. ej.
 * `dispute.created` y `funds_withdrawn`) no calculan sobre el mismo estado previo.
 * @param db Cliente.
 * @param paymentIntent PaymentIntent del cobro.
 * @param work Trabajo a ejecutar con el cliente transaccional.
 */
async function withChargeLock(db: Database, paymentIntent: string, work: (tx: Database) => Promise<void>): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`charge:${paymentIntent}`}))`);
    await work(tx as unknown as Database);
  });
}

/**
 * Revierte, sin pasar de lo otorgado ni del saldo disponible, la parte de los créditos
 * de un cobro que corresponde a `targetFraction` (acumulada para ese motivo).
 * @param db Cliente (dentro del candado del cobro).
 * @param grants Créditos del cobro.
 * @param paymentIntent PaymentIntent del cobro.
 * @param reason Motivo y clave de idempotencia (`note` del ajuste).
 * @param numerator Parte afectada del cobro (monto reembolsado o disputado).
 * @param denominator Monto total del cobro.
 */
async function revertShare(db: Database, grants: ChargeGrants, paymentIntent: string, reason: string, numerator: number, denominator: number): Promise<void> {
  const target = Math.round((grants.grantedHundredths * Math.min(numerator, denominator)) / denominator);
  const previousForReason = -(await ledgerSum(db, grants.teamId, { note: reason }));
  const room = grants.grantedHundredths - (await revertedOfCharge(db, grants.teamId, paymentIntent));
  const { availableHundredths } = await balanceOf(db, grants.teamId);
  // Si ya se gastaron créditos no se deja el saldo negativo (convención de los reembolsos de top-ups).
  const amount = Math.min(target - previousForReason, room, availableHundredths);
  if (amount <= 0) return;
  await adjust(db, { teamId: grants.teamId, amountHundredths: -amount, reason, staffId: null });
}

/**
 * Reembolso de un cobro (top-up o factura de suscripción): descuenta la parte
 * proporcional que siga disponible. `amount_refunded` es acumulado, así que solo se
 * descuenta lo que falte respecto de reembolsos previos.
 * @param deps Dependencias.
 * @param charge Cargo reembolsado.
 */
async function onChargeRefunded(deps: BillingDeps, charge: Stripe.Charge): Promise<void> {
  const paymentIntent = paymentIntentId(charge.payment_intent);
  if (!paymentIntent || charge.amount <= 0 || charge.amount_refunded <= 0) return;
  const grants = await grantsOfCharge(deps, paymentIntent);
  if (!grants) return;
  await withChargeLock(deps.db, paymentIntent, (tx) =>
    revertShare(tx, grants, paymentIntent, `refund:${paymentIntent}`, charge.amount_refunded, charge.amount),
  );
}

/** Estados de disputa que devuelven el dinero al comercio. */
const DISPUTE_WON = new Set(["won", "warning_closed"]);

/**
 * Estado vigente de una disputa, con el cargo expandido. Como las suscripciones, se relee
 * de Stripe: los eventos pueden llegar desordenados (`closed` antes que `created`).
 * @param deps Dependencias.
 * @param dispute Disputa tal como venía en el evento.
 * @throws Error de Stripe (el webhook responde 500 y Stripe reintenta).
 */
async function liveDispute(deps: BillingDeps, dispute: Stripe.Dispute): Promise<Stripe.Dispute> {
  return deps.stripe.disputes.retrieve(dispute.id, { expand: ["charge"] });
}

/**
 * Disputa de un cobro: mientras está abierta o perdida se revierten los créditos que
 * otorgó (proporcional al monto disputado); si se gana se restituye lo revertido. Todos
 * los eventos `charge.dispute.*` convergen aquí y actúan según el estado vigente, así que
 * repetirlos o recibirlos en otro orden no duplica ni pierde movimientos.
 * @param deps Dependencias.
 * @param eventDispute Disputa del evento.
 */
async function onDispute(deps: BillingDeps, eventDispute: Stripe.Dispute): Promise<void> {
  const dispute = await liveDispute(deps, eventDispute);
  const charge = typeof dispute.charge === "string" ? null : dispute.charge;
  const paymentIntent = paymentIntentId(dispute.payment_intent) ?? paymentIntentId(charge?.payment_intent);
  if (!paymentIntent || !charge || charge.amount <= 0 || dispute.amount <= 0) return;
  const grants = await grantsOfCharge(deps, paymentIntent);
  if (!grants) return;
  const reason = `dispute:${paymentIntent}:${dispute.id}`;
  const wonReason = `dispute-won:${paymentIntent}:${dispute.id}`;
  await withChargeLock(deps.db, paymentIntent, async (tx) => {
    if (!DISPUTE_WON.has(dispute.status)) {
      if ((await ledgerSum(tx, grants.teamId, { note: wonReason })) > 0) return;
      await revertShare(tx, grants, paymentIntent, reason, dispute.amount, charge.amount);
      return;
    }
    const pending = -(await ledgerSum(tx, grants.teamId, { note: reason })) - (await ledgerSum(tx, grants.teamId, { note: wonReason }));
    if (pending <= 0) return;
    const expiresAt = grants.expiresAt && grants.expiresAt.getTime() > Date.now() ? grants.expiresAt : new Date(Date.now() + billingPolicy.topupExpiresAfterDays * DAY_MS);
    await adjust(tx, { teamId: grants.teamId, amountHundredths: pending, reason: wonReason, ref: wonReason, expiresAt, staffId: null });
  });
}
