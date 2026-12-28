/**
 * Gestión de la suscripción dentro de la app: cambio de plan con prorrateo,
 * cancelación al fin del periodo, pausa y reintento de cobro. Sin `server-only`
 * y con la base y Stripe inyectados para probarlo con un Stripe simulado.
 *
 * Stripe es la fuente de verdad: cada acción lee la suscripción en vivo antes
 * de decidir y después sincroniza la fila local con la respuesta. Los webhooks
 * (`customer.subscription.*`, `invoice.*`) repiten esa sincronización de forma
 * idempotente, así que el orden entre ambos no importa.
 */
import Stripe from "stripe";
import type { z } from "zod";
import { type Cadence, type PlanChangeKind, type UpgradeCreditPlan, classifyPlanChange, planUpgradeCredits } from "@chizpa/credits";
import { AppError } from "@chizpa/shared";
import type { planTargetSchema } from "./schemas";

export type PlanTargetInput = z.infer<typeof planTargetSchema>;

type SubscriptionStatus = "trialing" | "active" | "past_due" | "paused" | "canceled" | "incomplete";

/** Suscripción local del equipo con los datos del plan vigente. */
export interface CurrentSubscription {
  stripeSubscriptionId: string | null;
  status: SubscriptionStatus;
  cadence: Cadence;
  extraRecurringCredits: number;
  currentPeriodStart: Date | null;
  currentPeriodEnd: Date | null;
  /** Inicio del último periodo cuyo cobro se confirmó; difiere de `currentPeriodStart` si el periodo no se pagó. */
  paidPeriodStart: Date | null;
  plan: { id: string; code: string; tier: number; monthlyCredits: number };
}

/** Precio activo de un plan y cadencia en Stripe. */
export interface PriceTarget {
  planId: string;
  code: string;
  tier: number;
  monthlyCredits: number;
  cadence: Cadence;
  stripePriceId: string;
}

/** Fila local tras sincronizar con Stripe. */
export interface SyncedSubscription {
  currentPeriodStart: Date | null;
  currentPeriodEnd: Date | null;
  cancelAt: Date | null;
}

export interface InvoiceRef {
  stripeInvoiceId: string;
  status: string;
  hostedUrl: string | null;
}

/** Acceso a la base que necesitan las acciones. */
export interface SubscriptionStore {
  current(teamId: string): Promise<CurrentSubscription | null>;
  priceFor(plan: string, cadence: Cadence): Promise<PriceTarget | null>;
  /**
   * Registra (o limpia con null) el cambio de plan agendado al fin del periodo.
   * `scheduleId` guarda el schedule de Stripe que lo gestiona para que solo su liberación lo limpie.
   */
  setPending(teamId: string, target: { planId: string; cadence: Cadence } | null, scheduleId?: string): Promise<void>;
  /** Serializa las operaciones que cambian el plan o cobran del mismo equipo (también entre instancias). */
  withTeamLock<T>(teamId: string, operation: () => Promise<T>): Promise<T>;
  sync(subscription: Stripe.Subscription): Promise<SyncedSubscription | null>;
  /** Otorga los créditos de un upgrade; idempotente por `ref`. */
  grantUpgrade(teamId: string, plan: UpgradeCreditPlan, ref: string): Promise<void>;
  /** Factura del equipo por su ID interno (nunca por un ID de Stripe del cliente). */
  invoice(teamId: string, invoiceId: string): Promise<InvoiceRef | null>;
}

export interface StripeApi {
  subscriptions: Pick<Stripe["subscriptions"], "retrieve" | "update" | "resume">;
  subscriptionSchedules: Pick<Stripe["subscriptionSchedules"], "create" | "update" | "release">;
  invoices: Pick<Stripe["invoices"], "createPreview" | "pay">;
}

export interface ActionDeps {
  stripe: StripeApi;
  store: SubscriptionStore;
  /** Días máximos de una pausa. */
  maxPauseDays: number;
  now?: () => Date;
}

const DAY_MS = 86_400_000;
/** Estados desde los que se puede cambiar el plan, cancelar o pausar. */
const MANAGEABLE = new Set<SubscriptionStatus>(["active", "trialing"]);

const toUnix = (date: Date) => Math.floor(date.getTime() / 1000);

/**
 * Traduce un error de Stripe a un `AppError` entendible; deja pasar los demás.
 * @param error Error capturado.
 * @throws AppError CONFLICT si el banco rechazó el pago; PROVIDER_FAILED para otros fallos de Stripe.
 */
function rethrowStripe(error: unknown): never {
  if (error instanceof AppError) throw error;
  if (error instanceof Stripe.errors.StripeCardError) {
    throw new AppError("CONFLICT", "El banco rechazó el pago. Actualiza tu método de pago e inténtalo de nuevo.", {
      declineCode: error.decline_code ?? error.code ?? null,
    });
  }
  if (error instanceof Stripe.errors.StripeError) {
    console.error(`Stripe ${error.type} ${error.code ?? ""}`.trim());
    throw new AppError("PROVIDER_FAILED", "Stripe no pudo completar la operación. Inténtalo de nuevo en unos minutos.");
  }
  throw error;
}

interface LoadedSubscription {
  current: CurrentSubscription;
  live: Stripe.Subscription;
  stripeSubscriptionId: string;
}

/**
 * Suscripción local y su estado en vivo en Stripe.
 * @param deps Dependencias.
 * @param teamId Equipo.
 * @throws AppError NOT_FOUND si el equipo no tiene suscripción; CONFLICT si ya está cancelada.
 */
async function load(deps: ActionDeps, teamId: string): Promise<LoadedSubscription> {
  const current = await deps.store.current(teamId);
  if (!current?.stripeSubscriptionId) throw new AppError("NOT_FOUND", "El equipo no tiene una suscripción activa.");
  if (current.status === "canceled") throw new AppError("CONFLICT", "La suscripción está cancelada. Suscríbete de nuevo para continuar.");
  try {
    const live = await deps.stripe.subscriptions.retrieve(current.stripeSubscriptionId);
    return { current, live, stripeSubscriptionId: current.stripeSubscriptionId };
  } catch (error) {
    return rethrowStripe(error);
  }
}

/** Ítem del plan (el de créditos extra recurrentes no cuenta). */
function planItemOf(live: Stripe.Subscription): Stripe.SubscriptionItem {
  const item = live.items.data.find((candidate) => candidate.price.metadata.kind !== "extra_credits");
  if (!item) throw new AppError("PROVIDER_FAILED", "La suscripción en Stripe no tiene un plan asociado.");
  return item;
}

const scheduleIdOf = (live: Stripe.Subscription) => (typeof live.schedule === "string" ? live.schedule : (live.schedule?.id ?? null));
const isCancelScheduled = (live: Stripe.Subscription) => Boolean(live.cancel_at || live.cancel_at_period_end);

/** Exige que el plan se pueda modificar (activo, sin cancelación ni pausa agendadas). */
function requireManageable(live: Stripe.Subscription, forPlanChange: boolean): void {
  if (live.pause_collection || live.status === "paused") throw new AppError("CONFLICT", "La suscripción está pausada. Reanúdala primero.");
  if (!MANAGEABLE.has(live.status as SubscriptionStatus)) {
    throw new AppError("CONFLICT", "Regulariza el pago pendiente antes de modificar la suscripción.");
  }
  if (forPlanChange && isCancelScheduled(live)) {
    throw new AppError("CONFLICT", "La suscripción termina al fin del periodo. Reactívala antes de cambiar de plan.");
  }
}

/**
 * Libera el schedule que gestiona la suscripción (cambio agendado), si existe.
 * @returns true si había uno.
 */
async function releaseSchedule(deps: ActionDeps, live: Stripe.Subscription): Promise<boolean> {
  const id = scheduleIdOf(live);
  if (!id) return false;
  await deps.stripe.subscriptionSchedules.release(id);
  return true;
}

export interface PlanChangeResult {
  kind: Exclude<PlanChangeKind, "none">;
  /** Cuándo rige el plan nuevo; null = ya. */
  effectiveAt: Date | null;
}

/**
 * Resuelve el destino y el tipo de cambio.
 * @throws AppError NOT_FOUND si no hay precio activo; CONFLICT si el plan pedido es el vigente.
 */
async function resolveChange(deps: ActionDeps, loaded: LoadedSubscription, input: PlanTargetInput) {
  const target = await deps.store.priceFor(input.plan, input.cadence);
  if (!target) throw new AppError("NOT_FOUND", "Ese plan no está disponible para la cadencia elegida.");
  const { current, live } = loaded;
  const planItem = planItemOf(live);
  const kind = classifyPlanChange({ tier: current.plan.tier, cadence: current.cadence }, { tier: target.tier, cadence: target.cadence });
  if (kind === "none" || planItem.price.id === target.stripePriceId) throw new AppError("CONFLICT", "Ya estás en ese plan y cadencia.");
  return { target, planItem, kind };
}

export interface PlanChangePreview {
  kind: Exclude<PlanChangeKind, "none">;
  /** Estimación (antes de impuestos de Stripe Tax) de lo que se cobra al confirmar; 0 en un downgrade. */
  dueNowMinor: number;
  currency: string;
  /** Cuándo rige el plan nuevo; null = ya. */
  effectiveAt: Date | null;
}

/**
 * Estima el cobro de un cambio de plan sin aplicarlo.
 * @param deps Dependencias.
 * @param teamId Equipo.
 * @param input Plan y cadencia de destino.
 * @throws AppError NOT_FOUND, CONFLICT o PROVIDER_FAILED según el caso.
 */
export async function previewPlanChange(deps: ActionDeps, teamId: string, input: PlanTargetInput): Promise<PlanChangePreview> {
  const loaded = await load(deps, teamId);
  requireManageable(loaded.live, true);
  const { target, planItem, kind } = await resolveChange(deps, loaded, input);
  const { current, live } = loaded;
  if (kind === "downgrade") return { kind, dueNowMinor: 0, currency: planItem.price.currency, effectiveAt: current.currentPeriodEnd };
  try {
    const now = (deps.now ?? (() => new Date()))();
    const preview = await deps.stripe.invoices.createPreview({
      customer: typeof live.customer === "string" ? live.customer : live.customer.id,
      subscription: live.id,
      subscription_details: {
        items: [{ id: planItem.id, price: target.stripePriceId }],
        proration_behavior: "always_invoice",
        proration_date: toUnix(now),
      },
    });
    // Mismo intervalo: se cobran solo los ajustes de prorrateo. Intervalo distinto: el ciclo se reinicia y la factura completa se cobra ya.
    const prorations = preview.lines.data.filter((line) => line.parent?.subscription_item_details?.proration);
    const due = target.cadence === current.cadence ? prorations.reduce((sum, line) => sum + line.amount, 0) : preview.total;
    return { kind, dueNowMinor: Math.max(0, due), currency: preview.currency, effectiveAt: null };
  } catch (error) {
    return rethrowStripe(error);
  }
}

/**
 * Cambia el plan. Un upgrade se cobra al instante con prorrateo (si el banco
 * rechaza el pago, el plan no cambia); un downgrade se agenda para el fin del
 * periodo pagado.
 * @param deps Dependencias.
 * @param teamId Equipo.
 * @param input Plan y cadencia de destino.
 * @returns Tipo de cambio y cuándo rige.
 * Corre bajo el lock del equipo: dos cambios simultáneos se ejecutan uno tras otro
 * y el segundo ve el estado ya cambiado (no se otorgan créditos dos veces).
 * @throws AppError NOT_FOUND, CONFLICT (pago rechazado, plan repetido, estado no válido) o PROVIDER_FAILED.
 */
export async function changePlan(deps: ActionDeps, teamId: string, input: PlanTargetInput): Promise<PlanChangeResult> {
  return deps.store.withTeamLock(teamId, async () => {
    const loaded = await load(deps, teamId);
    requireManageable(loaded.live, true);
    const { target, planItem, kind } = await resolveChange(deps, loaded, input);
    try {
      if (await releaseSchedule(deps, loaded.live)) await deps.store.setPending(teamId, null);
      if (kind === "upgrade") {
        await applyUpgrade(deps, teamId, loaded, planItem, target);
        return { kind, effectiveAt: null };
      }
      await scheduleDowngrade(deps, teamId, loaded.live, planItem, target);
      return { kind: "downgrade" as const, effectiveAt: loaded.current.currentPeriodEnd };
    } catch (error) {
      return rethrowStripe(error);
    }
  });
}

/** Upgrade inmediato: cobra el prorrateo, sincroniza y otorga los créditos que correspondan. */
async function applyUpgrade(
  deps: ActionDeps,
  teamId: string,
  { current, stripeSubscriptionId }: LoadedSubscription,
  planItem: Stripe.SubscriptionItem,
  target: PriceTarget,
): Promise<void> {
  const updated = await deps.stripe.subscriptions.update(stripeSubscriptionId, {
    items: [{ id: planItem.id, price: target.stripePriceId }],
    proration_behavior: "always_invoice",
    payment_behavior: "error_if_incomplete",
  });
  const row = await deps.store.sync(updated);
  await deps.store.setPending(teamId, null);
  if (!row) return;
  const periodReset = row.currentPeriodStart?.getTime() !== current.currentPeriodStart?.getTime();
  const credits = planUpgradeCredits({
    previousMonthlyCredits: current.plan.monthlyCredits + current.extraRecurringCredits,
    nextMonthlyCredits: target.monthlyCredits + current.extraRecurringCredits,
    periodReset,
  });
  const periodKey = row.currentPeriodStart ? toUnix(row.currentPeriodStart) : 0;
  await deps.store.grantUpgrade(teamId, credits, `stripe:upgrade:${stripeSubscriptionId}:${target.stripePriceId}:${periodKey}`);
}

/** Downgrade: schedule con la fase vigente intacta y el plan nuevo desde el siguiente periodo. */
async function scheduleDowngrade(
  deps: ActionDeps,
  teamId: string,
  live: Stripe.Subscription,
  planItem: Stripe.SubscriptionItem,
  target: PriceTarget,
): Promise<void> {
  const schedule = await deps.stripe.subscriptionSchedules.create({ from_subscription: live.id });
  try {
    const phase = schedule.phases[0];
    if (!phase) throw new AppError("PROVIDER_FAILED", "Stripe no devolvió la fase vigente de la suscripción.");
    const metadata = { app: live.metadata.app ?? "platform", teamId };
    const nextItems = live.items.data.map((item) => ({
      price: item.id === planItem.id ? target.stripePriceId : item.price.id,
      quantity: item.quantity ?? 1,
    }));
    await deps.stripe.subscriptionSchedules.update(schedule.id, {
      end_behavior: "release",
      proration_behavior: "none",
      phases: [
        {
          items: live.items.data.map((item) => ({ price: item.price.id, quantity: item.quantity ?? 1 })),
          start_date: phase.start_date,
          end_date: phase.end_date,
          metadata,
        },
        { items: nextItems, metadata },
      ],
    });
  } catch (error) {
    await deps.stripe.subscriptionSchedules.release(schedule.id).catch(() => undefined);
    throw error;
  }
  await deps.store.setPending(teamId, { planId: target.planId, cadence: target.cadence }, schedule.id);
}

/**
 * Descarta el cambio de plan agendado y deja la suscripción como está.
 * @throws AppError CONFLICT si no hay un cambio agendado.
 */
export async function cancelPendingChange(deps: ActionDeps, teamId: string): Promise<void> {
  await deps.store.withTeamLock(teamId, async () => {
    const { live } = await load(deps, teamId);
    try {
      if (!(await releaseSchedule(deps, live))) throw new AppError("CONFLICT", "No hay un cambio de plan agendado.");
    } catch (error) {
      return rethrowStripe(error);
    }
    await deps.store.setPending(teamId, null);
  });
}

/**
 * Cancela la suscripción al terminar el periodo ya pagado (se conserva el acceso hasta entonces).
 * Corre bajo el lock del equipo.
 * @returns Fecha en que termina.
 * @throws AppError NOT_FOUND, CONFLICT o PROVIDER_FAILED.
 */
export async function cancelAtPeriodEnd(deps: ActionDeps, teamId: string): Promise<{ endsAt: Date | null }> {
  return deps.store.withTeamLock(teamId, async () => {
    const loaded = await load(deps, teamId);
    requireManageable(loaded.live, false);
    try {
      if (await releaseSchedule(deps, loaded.live)) await deps.store.setPending(teamId, null);
      const updated = await deps.stripe.subscriptions.update(loaded.stripeSubscriptionId, { cancel_at_period_end: true });
      const row = await deps.store.sync(updated);
      return { endsAt: row?.cancelAt ?? row?.currentPeriodEnd ?? null };
    } catch (error) {
      return rethrowStripe(error);
    }
  });
}

/**
 * Quita la cancelación agendada.
 * Limpia `cancel_at_period_end` o, si la cancelación tiene fecha fija, `cancel_at`
 * (Stripe no admite ambos en la misma llamada) y verifica el resultado.
 * @throws AppError CONFLICT si la suscripción no estaba por cancelarse; PROVIDER_FAILED si Stripe sigue cancelándola.
 */
export async function reactivate(deps: ActionDeps, teamId: string): Promise<void> {
  await deps.store.withTeamLock(teamId, async () => {
    const { live, stripeSubscriptionId } = await load(deps, teamId);
    if (!isCancelScheduled(live)) throw new AppError("CONFLICT", "La suscripción no está programada para cancelarse.");
    try {
      // Stripe rechaza los dos parámetros juntos: `cancel_at_period_end: false` ya limpia también `cancel_at`,
      // y una cancelación con fecha fija (sin esa marca) solo se quita vaciando `cancel_at`.
      const clear = live.cancel_at_period_end ? { cancel_at_period_end: false } : { cancel_at: "" as const };
      const updated = await deps.stripe.subscriptions.update(stripeSubscriptionId, clear);
      if (isCancelScheduled(updated)) throw new AppError("PROVIDER_FAILED", "Stripe no quitó la cancelación. Inténtalo de nuevo en unos minutos.");
      await deps.store.sync(updated);
    } catch (error) {
      rethrowStripe(error);
    }
  });
}

/**
 * Pausa el cobro (las facturas durante la pausa se anulan) hasta un máximo de días configurable.
 * El equipo queda en solo lectura mientras dura y no recibe créditos del plan ni bonus; el
 * periodo que venza durante la pausa se cobra al reanudar (ver `resume`).
 * Corre bajo el lock del equipo.
 * @returns Fecha en que se reanuda sola.
 * @throws AppError CONFLICT si no está activa o ya está pausada.
 */
export async function pause(deps: ActionDeps, teamId: string): Promise<{ resumesAt: Date }> {
  return deps.store.withTeamLock(teamId, async () => {
    const loaded = await load(deps, teamId);
    requireManageable(loaded.live, false);
    const resumesAt = new Date((deps.now ?? (() => new Date()))().getTime() + deps.maxPauseDays * DAY_MS);
    try {
      const updated = await deps.stripe.subscriptions.update(loaded.stripeSubscriptionId, {
        pause_collection: { behavior: "void", resumes_at: toUnix(resumesAt) },
      });
      await deps.store.sync(updated);
      return { resumesAt };
    } catch (error) {
      return rethrowStripe(error);
    }
  });
}

/** Inicio del periodo en curso según Stripe; si no viene, el de la fila local. */
function livePeriodStart(live: Stripe.Subscription, current: CurrentSubscription): Date | null {
  const unix = planItemOf(live).current_period_start;
  return typeof unix === "number" ? new Date(unix * 1000) : current.currentPeriodStart;
}

/**
 * Quita la pausa en Stripe. Una pausa con `pause_collection` se quita con `update`;
 * una suscripción en estado `paused` (sin método de pago al terminar la prueba) solo se
 * reanuda con `resume`. Con un periodo sin pagar, ambas reinician el ciclo y cobran ya;
 * si el pago falla la pausa sigue.
 */
function resumeInStripe(deps: ActionDeps, live: Stripe.Subscription, subscriptionId: string, unpaidPeriod: boolean): Promise<Stripe.Subscription> {
  if (live.pause_collection) {
    const params: Stripe.SubscriptionUpdateParams = { pause_collection: "" };
    if (unpaidPeriod) {
      params.billing_cycle_anchor = { type: "now" };
      params.proration_behavior = "none";
      params.payment_behavior = "error_if_incomplete";
    }
    return deps.stripe.subscriptions.update(subscriptionId, params);
  }
  return deps.stripe.subscriptions.resume(subscriptionId, {
    billing_cycle_anchor: { type: unpaidPeriod ? "now" : "unchanged" },
    proration_behavior: "none",
    payment_behavior: "resume_on_payment_success",
  });
}

/**
 * Reanuda el cobro de una suscripción pausada. Si durante la pausa venció un
 * periodo (su factura se anuló), reanudar lo cobra ya: reinicia el ciclo, cobra
 * y otorga los créditos del plan; si el banco rechaza el pago la pausa sigue.
 * @throws AppError CONFLICT si no está pausada o el banco rechaza el cobro.
 */
export async function resume(deps: ActionDeps, teamId: string): Promise<void> {
  await deps.store.withTeamLock(teamId, async () => {
    const { current, live, stripeSubscriptionId } = await load(deps, teamId);
    if (!live.pause_collection && live.status !== "paused") throw new AppError("CONFLICT", "La suscripción no está pausada.");
    const periodStart = livePeriodStart(live, current);
    const unpaidPeriod = live.status !== "trialing" && periodStart?.getTime() !== current.paidPeriodStart?.getTime();
    try {
      const updated = await resumeInStripe(deps, live, stripeSubscriptionId, unpaidPeriod);
      const row = await deps.store.sync(updated);
      if (!unpaidPeriod || !row?.currentPeriodStart) return;
      await deps.store.grantUpgrade(teamId, { kind: "allotment" }, `stripe:resume:${stripeSubscriptionId}:${toUnix(row.currentPeriodStart)}`);
    } catch (error) {
      rethrowStripe(error);
    }
  });
}

/**
 * Reintenta el cobro de una factura abierta del equipo. El resultado definitivo
 * llega por el webhook `invoice.paid`.
 * @param deps Dependencias.
 * @param teamId Equipo.
 * @param invoiceId ID interno de la factura (debe pertenecer al equipo).
 * @returns Estado de la factura tras el intento.
 * @throws AppError NOT_FOUND si no es del equipo; CONFLICT si ya no está abierta o el banco rechaza.
 */
export async function retryPayment(deps: ActionDeps, teamId: string, invoiceId: string): Promise<{ status: string }> {
  const invoice = await deps.store.invoice(teamId, invoiceId);
  if (!invoice) throw new AppError("NOT_FOUND", "Factura no encontrada.");
  if (invoice.status !== "open") throw new AppError("CONFLICT", "Esa factura ya no está pendiente de pago.");
  try {
    const paid = await deps.stripe.invoices.pay(invoice.stripeInvoiceId);
    return { status: paid.status ?? "open" };
  } catch (error) {
    if (error instanceof Stripe.errors.StripeCardError) {
      throw new AppError("CONFLICT", "El banco rechazó el pago. Actualiza tu método de pago e inténtalo de nuevo.", {
        declineCode: error.decline_code ?? error.code ?? null,
        hostedUrl: invoice.hostedUrl,
      });
    }
    return rethrowStripe(error);
  }
}
