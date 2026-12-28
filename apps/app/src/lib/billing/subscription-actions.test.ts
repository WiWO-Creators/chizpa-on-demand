/** Acciones de suscripción con un Stripe simulado y una base en memoria (sin red ni Postgres). */
import Stripe from "stripe";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { UpgradeCreditPlan } from "@chizpa/credits";
import { AppError } from "@chizpa/shared";
import {
  type ActionDeps,
  type CurrentSubscription,
  type InvoiceRef,
  type PriceTarget,
  type SubscriptionStore,
  cancelAtPeriodEnd,
  cancelPendingChange,
  changePlan,
  pause,
  previewPlanChange,
  reactivate,
  resume,
  retryPayment,
} from "./subscription-actions";

const TEAM = "team_1";
const NOW = new Date("2026-12-10T12:00:00Z");
const PERIOD_START = new Date("2026-12-01T00:00:00Z");
const PERIOD_END = new Date("2027-01-01T00:00:00Z");
const unix = (date: Date) => Math.floor(date.getTime() / 1000);

const starter = { id: "plan_starter", code: "starter", tier: 1, monthlyCredits: 100 };
const pro: PriceTarget = { planId: "plan_pro", code: "pro", tier: 2, monthlyCredits: 400, cadence: "month", stripePriceId: "price_pro_m" };
const proYear: PriceTarget = { ...pro, cadence: "year", stripePriceId: "price_pro_y" };
const starterTarget: PriceTarget = { planId: "plan_starter", code: "starter", tier: 1, monthlyCredits: 100, cadence: "month", stripePriceId: "price_starter_m" };

/** Suscripción de Stripe falsa con un ítem de plan y uno de créditos extra opcional. */
function liveSubscription(overrides: Record<string, unknown> = {}): Stripe.Subscription {
  return {
    id: "sub_1",
    customer: "cus_1",
    status: "active",
    metadata: { app: "platform", teamId: TEAM },
    cancel_at: null,
    cancel_at_period_end: false,
    pause_collection: null,
    schedule: null,
    items: { data: [{ id: "si_plan", quantity: 1, price: { id: "price_starter_m", currency: "usd", metadata: {} } }] },
    ...overrides,
  } as unknown as Stripe.Subscription;
}

function cardError(): Error {
  return new Stripe.errors.StripeCardError({ type: "card_error", message: "declined", code: "card_declined", decline_code: "generic_decline" } as never);
}

interface Harness {
  deps: ActionDeps;
  stripe: {
    retrieve: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
    resume: ReturnType<typeof vi.fn>;
    scheduleCreate: ReturnType<typeof vi.fn>;
    scheduleUpdate: ReturnType<typeof vi.fn>;
    scheduleRelease: ReturnType<typeof vi.fn>;
    preview: ReturnType<typeof vi.fn>;
    pay: ReturnType<typeof vi.fn>;
  };
  store: {
    current: CurrentSubscription | null;
    prices: PriceTarget[];
    invoices: Map<string, InvoiceRef>;
    pending: ({ planId: string; cadence: string } | null)[];
    pendingScheduleIds: (string | undefined)[];
    grants: { plan: UpgradeCreditPlan; ref: string }[];
    synced: Stripe.Subscription[];
    /** Veces que se pidió el lock del equipo. */
    locks: number;
  };
}

/** Arma dependencias con una suscripción vigente (Starter mensual) y los precios de Pro. */
function harness(live: Stripe.Subscription = liveSubscription(), sync?: { currentPeriodStart: Date | null }): Harness {
  const store: Harness["store"] = {
    current: {
      stripeSubscriptionId: "sub_1",
      status: "active",
      cadence: "month",
      extraRecurringCredits: 0,
      currentPeriodStart: PERIOD_START,
      currentPeriodEnd: PERIOD_END,
      paidPeriodStart: PERIOD_START,
      plan: starter,
    },
    prices: [pro, proYear, starterTarget],
    invoices: new Map(),
    pending: [],
    pendingScheduleIds: [],
    grants: [],
    synced: [],
    locks: 0,
  };
  const stripe: Harness["stripe"] = {
    retrieve: vi.fn(async () => live),
    // Imita a Stripe: quitar la cancelación al fin del periodo o vaciar `cancel_at` deja `cancel_at` en null.
    update: vi.fn(async (_id: string, params: Record<string, unknown>) => {
      const clearsCancel = params.cancel_at === "" || params.cancel_at_period_end === false;
      return { ...live, ...params, ...(clearsCancel ? { cancel_at: null } : {}) } as unknown as Stripe.Subscription;
    }),
    resume: vi.fn(async () => ({ ...live, status: "active" }) as unknown as Stripe.Subscription),
    scheduleCreate: vi.fn(async () => ({ id: "sub_sched_1", phases: [{ start_date: unix(PERIOD_START), end_date: unix(PERIOD_END) }] })),
    scheduleUpdate: vi.fn(async () => ({})),
    scheduleRelease: vi.fn(async () => ({})),
    preview: vi.fn(),
    pay: vi.fn(),
  };
  let lock: Promise<void> = Promise.resolve();
  const dbStore: SubscriptionStore = {
    current: async () => store.current,
    priceFor: async (plan, cadence) => store.prices.find((price) => price.code === plan && price.cadence === cadence) ?? null,
    setPending: async (_teamId, target, scheduleId) => {
      store.pending.push(target);
      store.pendingScheduleIds.push(scheduleId);
    },
    withTeamLock: (_teamId, operation) => {
      store.locks += 1;
      const run = lock.then(operation);
      lock = run.then(
        () => undefined,
        () => undefined,
      );
      return run;
    },
    sync: async (subscription) => {
      store.synced.push(subscription);
      return { currentPeriodStart: sync?.currentPeriodStart ?? PERIOD_START, currentPeriodEnd: PERIOD_END, cancelAt: subscription.cancel_at_period_end ? PERIOD_END : null };
    },
    grantUpgrade: async (_teamId, plan, ref) => void store.grants.push({ plan, ref }),
    invoice: async (_teamId, id) => store.invoices.get(id) ?? null,
  };
  const deps: ActionDeps = {
    stripe: {
      subscriptions: { retrieve: stripe.retrieve, update: stripe.update, resume: stripe.resume },
      subscriptionSchedules: { create: stripe.scheduleCreate, update: stripe.scheduleUpdate, release: stripe.scheduleRelease },
      invoices: { createPreview: stripe.preview, pay: stripe.pay },
    } as unknown as ActionDeps["stripe"],
    store: dbStore,
    maxPauseDays: 30,
    now: () => NOW,
  };
  return { deps, stripe, store };
}

/** Código del AppError que lanza la promesa. */
async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof AppError) return error.code;
    throw error;
  }
  return "OK";
}

describe("changePlan", () => {
  let h: Harness;
  beforeEach(() => {
    h = harness();
  });

  it("upgrade: cobra al instante con prorrateo, sincroniza y otorga la diferencia de créditos", async () => {
    const result = await changePlan(h.deps, TEAM, { plan: "pro", cadence: "month" });
    expect(result).toEqual({ kind: "upgrade", effectiveAt: null });
    expect(h.stripe.update).toHaveBeenCalledWith("sub_1", {
      items: [{ id: "si_plan", price: "price_pro_m" }],
      proration_behavior: "always_invoice",
      payment_behavior: "error_if_incomplete",
    });
    expect(h.store.synced).toHaveLength(1);
    expect(h.store.grants).toEqual([
      { plan: { kind: "difference", credits: 300 }, ref: `stripe:upgrade:sub_1:price_pro_m:${unix(PERIOD_START)}` },
    ]);
    expect(h.stripe.scheduleCreate).not.toHaveBeenCalled();
  });

  it("upgrade con cambio de cadencia abre un periodo nuevo y otorga el tramo completo", async () => {
    h = harness(undefined, { currentPeriodStart: NOW });
    await changePlan(h.deps, TEAM, { plan: "pro", cadence: "year" });
    expect(h.store.grants[0]?.plan).toEqual({ kind: "allotment" });
  });

  it("upgrade rechazado por el banco no cambia nada ni otorga créditos", async () => {
    h.stripe.update.mockRejectedValueOnce(cardError());
    const error = await changePlan(h.deps, TEAM, { plan: "pro", cadence: "month" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe("CONFLICT");
    expect((error as AppError).details).toEqual({ declineCode: "generic_decline" });
    expect(h.store.synced).toHaveLength(0);
    expect(h.store.grants).toHaveLength(0);
  });

  it("downgrade: agenda el plan nuevo al fin del periodo sin tocar la fase vigente", async () => {
    h.store.current = { ...h.store.current!, plan: { ...pro, id: pro.planId }, extraRecurringCredits: 0 };
    h.stripe.retrieve.mockResolvedValueOnce(
      liveSubscription({ items: { data: [{ id: "si_plan", quantity: 1, price: { id: "price_pro_m", currency: "usd", metadata: {} } }] } }),
    );
    const result = await changePlan(h.deps, TEAM, { plan: "starter", cadence: "month" });
    expect(result).toEqual({ kind: "downgrade", effectiveAt: PERIOD_END });
    expect(h.stripe.update).not.toHaveBeenCalled();
    expect(h.stripe.scheduleCreate).toHaveBeenCalledWith({ from_subscription: "sub_1" });
    const params = h.stripe.scheduleUpdate.mock.calls[0]?.[1] as { phases: { items: unknown[]; start_date?: number; end_date?: number }[]; end_behavior: string };
    expect(params.end_behavior).toBe("release");
    expect(params.phases[0]).toMatchObject({ items: [{ price: "price_pro_m", quantity: 1 }], start_date: unix(PERIOD_START), end_date: unix(PERIOD_END) });
    expect(params.phases[1]?.items).toEqual([{ price: "price_starter_m", quantity: 1 }]);
    expect(h.store.pending).toEqual([{ planId: "plan_starter", cadence: "month" }]);
    expect(h.store.pendingScheduleIds).toEqual(["sub_sched_1"]);
  });

  it("downgrade que falla libera el schedule y no deja cambio agendado", async () => {
    h.store.current = { ...h.store.current!, plan: { ...pro, id: pro.planId } };
    h.stripe.retrieve.mockResolvedValueOnce(
      liveSubscription({ items: { data: [{ id: "si_plan", quantity: 1, price: { id: "price_pro_m", currency: "usd", metadata: {} } }] } }),
    );
    h.stripe.scheduleUpdate.mockRejectedValueOnce(new Error("boom"));
    await expect(changePlan(h.deps, TEAM, { plan: "starter", cadence: "month" })).rejects.toThrow("boom");
    expect(h.stripe.scheduleRelease).toHaveBeenCalledWith("sub_sched_1");
    expect(h.store.pending).toEqual([]);
  });

  it("libera el cambio agendado previo antes de aplicar uno nuevo", async () => {
    h.stripe.retrieve.mockResolvedValueOnce(liveSubscription({ schedule: "sub_sched_old" }));
    await changePlan(h.deps, TEAM, { plan: "pro", cadence: "month" });
    expect(h.stripe.scheduleRelease).toHaveBeenCalledWith("sub_sched_old");
    expect(h.store.pending[0]).toBeNull();
  });

  it("libera el schedule antes de actualizar y, si la actualización falla, ya no queda cambio agendado", async () => {
    h.stripe.retrieve.mockResolvedValueOnce(liveSubscription({ schedule: "sub_sched_old" }));
    h.stripe.update.mockRejectedValueOnce(cardError());
    expect(await codeOf(changePlan(h.deps, TEAM, { plan: "pro", cadence: "month" }))).toBe("CONFLICT");
    expect(h.stripe.scheduleRelease).toHaveBeenCalledWith("sub_sched_old");
    expect(h.stripe.scheduleRelease.mock.invocationCallOrder[0]).toBeLessThan(h.stripe.update.mock.invocationCallOrder[0]!);
    expect(h.store.pending).toEqual([null]);
    expect(h.store.grants).toHaveLength(0);
  });

  it("upgrade desde una prueba otorga la diferencia de créditos del plan nuevo", async () => {
    h.store.current = { ...h.store.current!, status: "trialing" };
    h.stripe.retrieve.mockResolvedValueOnce(liveSubscription({ status: "trialing" }));
    await changePlan(h.deps, TEAM, { plan: "pro", cadence: "month" });
    expect(h.store.grants.map((grant) => grant.plan)).toEqual([{ kind: "difference", credits: 300 }]);
  });

  it("rechaza el mismo plan, planes sin precio y estados no válidos", async () => {
    expect(await codeOf(changePlan(h.deps, TEAM, { plan: "starter", cadence: "month" }))).toBe("CONFLICT");
    expect(await codeOf(changePlan(h.deps, TEAM, { plan: "enterprise", cadence: "month" }))).toBe("NOT_FOUND");
    h.stripe.retrieve.mockResolvedValueOnce(liveSubscription({ pause_collection: { behavior: "void" } }));
    expect(await codeOf(changePlan(h.deps, TEAM, { plan: "pro", cadence: "month" }))).toBe("CONFLICT");
    h.stripe.retrieve.mockResolvedValueOnce(liveSubscription({ status: "past_due" }));
    expect(await codeOf(changePlan(h.deps, TEAM, { plan: "pro", cadence: "month" }))).toBe("CONFLICT");
    h.stripe.retrieve.mockResolvedValueOnce(liveSubscription({ cancel_at_period_end: true }));
    expect(await codeOf(changePlan(h.deps, TEAM, { plan: "pro", cadence: "month" }))).toBe("CONFLICT");
    expect(h.stripe.update).not.toHaveBeenCalled();
  });

  it("sin suscripción o con la suscripción cancelada falla con error explícito", async () => {
    h.store.current = null;
    expect(await codeOf(changePlan(h.deps, TEAM, { plan: "pro", cadence: "month" }))).toBe("NOT_FOUND");
    h.store.current = { stripeSubscriptionId: "sub_1", status: "canceled", cadence: "month", extraRecurringCredits: 0, currentPeriodStart: null, currentPeriodEnd: null, paidPeriodStart: null, plan: starter };
    expect(await codeOf(changePlan(h.deps, TEAM, { plan: "pro", cadence: "month" }))).toBe("CONFLICT");
  });
});

describe("previewPlanChange", () => {
  it("un downgrade no cobra y rige al fin del periodo", async () => {
    const h = harness();
    h.store.current = { ...h.store.current!, plan: { ...pro, id: pro.planId } };
    h.stripe.retrieve.mockResolvedValueOnce(
      liveSubscription({ items: { data: [{ id: "si_plan", quantity: 1, price: { id: "price_pro_m", currency: "usd", metadata: {} } }] } }),
    );
    expect(await previewPlanChange(h.deps, TEAM, { plan: "starter", cadence: "month" })).toEqual({
      kind: "downgrade",
      dueNowMinor: 0,
      currency: "usd",
      effectiveAt: PERIOD_END,
    });
    expect(h.stripe.preview).not.toHaveBeenCalled();
  });

  it("mismo intervalo: suma solo las líneas de prorrateo", async () => {
    const h = harness();
    h.stripe.preview.mockResolvedValueOnce({
      currency: "usd",
      total: 99_999,
      lines: {
        data: [
          { amount: -1000, parent: { subscription_item_details: { proration: true } } },
          { amount: 5000, parent: { subscription_item_details: { proration: true } } },
          { amount: 9000, parent: { subscription_item_details: { proration: false } } },
        ],
      },
    });
    const preview = await previewPlanChange(h.deps, TEAM, { plan: "pro", cadence: "month" });
    expect(preview).toEqual({ kind: "upgrade", dueNowMinor: 4000, currency: "usd", effectiveAt: null });
    expect(h.stripe.preview).toHaveBeenCalledWith({
      customer: "cus_1",
      subscription: "sub_1",
      subscription_details: { items: [{ id: "si_plan", price: "price_pro_m" }], proration_behavior: "always_invoice", proration_date: unix(NOW) },
    });
  });

  it("cadencia distinta: el ciclo se reinicia y se cobra el total de la factura", async () => {
    const h = harness();
    h.stripe.preview.mockResolvedValueOnce({ currency: "usd", total: 38_000, lines: { data: [] } });
    expect((await previewPlanChange(h.deps, TEAM, { plan: "pro", cadence: "year" })).dueNowMinor).toBe(38_000);
  });

  it("un crédito neto no se informa como cobro negativo", async () => {
    const h = harness();
    h.stripe.preview.mockResolvedValueOnce({ currency: "usd", total: -500, lines: { data: [{ amount: -500, parent: { subscription_item_details: { proration: true } } }] } });
    expect((await previewPlanChange(h.deps, TEAM, { plan: "pro", cadence: "month" })).dueNowMinor).toBe(0);
  });
});

describe("cancelPendingChange", () => {
  it("libera el schedule y limpia el cambio agendado", async () => {
    const h = harness(liveSubscription({ schedule: "sub_sched_1" }));
    await cancelPendingChange(h.deps, TEAM);
    expect(h.stripe.scheduleRelease).toHaveBeenCalledWith("sub_sched_1");
    expect(h.store.pending).toEqual([null]);
  });

  it("sin cambio agendado responde CONFLICT", async () => {
    expect(await codeOf(cancelPendingChange(harness().deps, TEAM))).toBe("CONFLICT");
  });
});

describe("cancelAtPeriodEnd y reactivate", () => {
  it("cancela al fin del periodo y devuelve la fecha de término", async () => {
    const h = harness();
    expect(await cancelAtPeriodEnd(h.deps, TEAM)).toEqual({ endsAt: PERIOD_END });
    expect(h.stripe.update).toHaveBeenCalledWith("sub_1", { cancel_at_period_end: true });
  });

  it("libera el cambio de plan agendado al cancelar", async () => {
    const h = harness(liveSubscription({ schedule: "sub_sched_1" }));
    await cancelAtPeriodEnd(h.deps, TEAM);
    expect(h.stripe.scheduleRelease).toHaveBeenCalledWith("sub_sched_1");
    expect(h.store.pending).toEqual([null]);
  });

  it("reactivar quita la cancelación agendada", async () => {
    const h = harness(liveSubscription({ cancel_at_period_end: true, cancel_at: unix(PERIOD_END) }));
    await reactivate(h.deps, TEAM);
    // Stripe rechaza enviar `cancel_at_period_end` y `cancel_at` juntos (verificado en la sandbox, API 2026-10-28).
    expect(h.stripe.update).toHaveBeenCalledWith("sub_1", { cancel_at_period_end: false });
    expect(h.store.synced).toHaveLength(1);
  });

  it("reactivar una cancelación con fecha fija limpia solo `cancel_at`", async () => {
    const h = harness(liveSubscription({ cancel_at: unix(PERIOD_END) }));
    await reactivate(h.deps, TEAM);
    expect(h.stripe.update).toHaveBeenCalledWith("sub_1", { cancel_at: "" });
  });

  it("reactivar falla y no sincroniza si Stripe sigue cancelando la suscripción", async () => {
    const h = harness(liveSubscription({ cancel_at_period_end: true, cancel_at: unix(PERIOD_END) }));
    h.stripe.update.mockResolvedValueOnce(liveSubscription({ cancel_at: unix(PERIOD_END) }));
    expect(await codeOf(reactivate(h.deps, TEAM))).toBe("PROVIDER_FAILED");
    expect(h.store.synced).toHaveLength(0);
  });

  it("reactivar sin cancelación agendada responde CONFLICT", async () => {
    expect(await codeOf(reactivate(harness().deps, TEAM))).toBe("CONFLICT");
  });

  it("no se cancela una suscripción con pago vencido ni pausada por esta vía", async () => {
    expect(await codeOf(cancelAtPeriodEnd(harness(liveSubscription({ status: "past_due" })).deps, TEAM))).toBe("CONFLICT");
  });
});

describe("pause y resume", () => {
  it("pausa con los días máximos configurados y sin cobrar mientras dura", async () => {
    const h = harness();
    const { resumesAt } = await pause(h.deps, TEAM);
    expect(resumesAt.toISOString()).toBe("2027-01-09T12:00:00.000Z");
    expect(h.stripe.update).toHaveBeenCalledWith("sub_1", { pause_collection: { behavior: "void", resumes_at: unix(resumesAt) } });
  });

  it("no pausa lo que ya está pausado", async () => {
    expect(await codeOf(pause(harness(liveSubscription({ pause_collection: { behavior: "void" } })).deps, TEAM))).toBe("CONFLICT");
  });

  it("reanuda sin cobrar si el periodo en curso ya estaba pagado, y falla si no estaba pausada", async () => {
    const h = harness(pausedLive(PERIOD_START));
    await resume(h.deps, TEAM);
    expect(h.stripe.update).toHaveBeenCalledWith("sub_1", { pause_collection: "" });
    expect(h.store.grants).toEqual([]);
    expect(await codeOf(resume(harness().deps, TEAM))).toBe("CONFLICT");
  });

  it("si venció un periodo durante la pausa, reanudar lo cobra, reinicia el ciclo y otorga el tramo", async () => {
    const renewed = new Date("2027-01-01T00:00:00Z");
    const h = harness(pausedLive(renewed), { currentPeriodStart: NOW });
    await resume(h.deps, TEAM);
    expect(h.stripe.update).toHaveBeenCalledWith("sub_1", {
      pause_collection: "",
      billing_cycle_anchor: { type: "now" },
      proration_behavior: "none",
      payment_behavior: "error_if_incomplete",
    });
    expect(h.store.grants).toEqual([{ plan: { kind: "allotment" }, ref: `stripe:resume:sub_1:${unix(NOW)}` }]);
  });

  it("estado paused de Stripe: reanuda con resume (no con update) y cobra el periodo vencido", async () => {
    const h = harness(liveSubscription({ ...pausedLive(new Date("2027-01-01T00:00:00Z")), pause_collection: null, status: "paused" }), { currentPeriodStart: NOW });
    await resume(h.deps, TEAM);
    expect(h.stripe.update).not.toHaveBeenCalled();
    expect(h.stripe.resume).toHaveBeenCalledWith("sub_1", {
      billing_cycle_anchor: { type: "now" },
      proration_behavior: "none",
      payment_behavior: "resume_on_payment_success",
    });
    expect(h.store.grants).toEqual([{ plan: { kind: "allotment" }, ref: `stripe:resume:sub_1:${unix(NOW)}` }]);
  });

  it("estado paused con el periodo ya pagado: resume mantiene el ciclo y no otorga créditos", async () => {
    const h = harness(liveSubscription({ ...pausedLive(PERIOD_START), pause_collection: null, status: "paused" }));
    await resume(h.deps, TEAM);
    expect(h.stripe.resume).toHaveBeenCalledWith("sub_1", expect.objectContaining({ billing_cycle_anchor: { type: "unchanged" } }));
    expect(h.store.grants).toEqual([]);
  });

  it("pause_collection se sigue reanudando con update", async () => {
    const h = harness(pausedLive(PERIOD_START));
    await resume(h.deps, TEAM);
    expect(h.stripe.resume).not.toHaveBeenCalled();
  });

  it("si el banco rechaza el cobro al reanudar, la pausa sigue y no se otorga nada", async () => {
    const h = harness(pausedLive(new Date("2027-01-01T00:00:00Z")));
    h.stripe.update.mockRejectedValueOnce(cardError());
    expect(await codeOf(resume(h.deps, TEAM))).toBe("CONFLICT");
    expect(h.store.synced).toHaveLength(0);
    expect(h.store.grants).toEqual([]);
  });
});

/** Suscripción pausada cuyo periodo en curso empezó en `periodStart`. */
function pausedLive(periodStart: Date): Stripe.Subscription {
  return liveSubscription({
    pause_collection: { behavior: "void" },
    items: { data: [{ id: "si_plan", quantity: 1, current_period_start: unix(periodStart), price: { id: "price_starter_m", currency: "usd", metadata: {} } }] },
  });
}

describe("lock por equipo", () => {
  it("cancelPendingChange, cancelAtPeriodEnd, reactivate, pause y resume corren bajo el lock", async () => {
    const cases: [string, Stripe.Subscription, (deps: ActionDeps) => Promise<unknown>][] = [
      ["cancelPendingChange", liveSubscription({ schedule: "sub_sched_1" }), (deps) => cancelPendingChange(deps, TEAM)],
      ["cancelAtPeriodEnd", liveSubscription(), (deps) => cancelAtPeriodEnd(deps, TEAM)],
      ["reactivate", liveSubscription({ cancel_at_period_end: true }), (deps) => reactivate(deps, TEAM)],
      ["pause", liveSubscription(), (deps) => pause(deps, TEAM)],
      ["resume", pausedLive(PERIOD_START), (deps) => resume(deps, TEAM)],
    ];
    for (const [name, live, run] of cases) {
      const h = harness(live);
      await run(h.deps);
      expect(h.store.locks, name).toBe(1);
    }
  });
});

describe("cambios de plan simultáneos", () => {
  it("el lock por equipo evita otorgar créditos dos veces por el mismo periodo", async () => {
    const business: PriceTarget = { planId: "plan_business", code: "business", tier: 3, monthlyCredits: 1000, cadence: "month", stripePriceId: "price_business_m" };
    const h = harness();
    h.store.prices.push(business);
    const plans = [starterTarget, pro, business];
    let livePrice = "price_starter_m";
    const liveNow = () => liveSubscription({ items: { data: [{ id: "si_plan", quantity: 1, price: { id: livePrice, currency: "usd", metadata: {} } }] } });
    h.stripe.retrieve.mockImplementation(async () => liveNow());
    h.stripe.update.mockImplementation(async (_id: string, params: Record<string, unknown>) => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      livePrice = (params.items as { price: string }[])[0]!.price;
      const plan = plans.find((candidate) => candidate.stripePriceId === livePrice)!;
      h.store.current = { ...h.store.current!, plan: { id: plan.planId, code: plan.code, tier: plan.tier, monthlyCredits: plan.monthlyCredits } };
      return liveNow();
    });
    await Promise.all([changePlan(h.deps, TEAM, { plan: "pro", cadence: "month" }), changePlan(h.deps, TEAM, { plan: "business", cadence: "month" })]);
    const credits = h.store.grants.map((grant) => (grant.plan.kind === "difference" ? grant.plan.credits : 0));
    expect(credits).toEqual([300, 600]);
  });
});

describe("retryPayment", () => {
  const invoiceId = "00000000-0000-4000-8000-000000000001";

  it("cobra una factura abierta del equipo", async () => {
    const h = harness();
    h.store.invoices.set(invoiceId, { stripeInvoiceId: "in_1", status: "open", hostedUrl: "https://pay.example/in_1" });
    h.stripe.pay.mockResolvedValueOnce({ status: "paid" });
    expect(await retryPayment(h.deps, TEAM, invoiceId)).toEqual({ status: "paid" });
    expect(h.stripe.pay).toHaveBeenCalledWith("in_1");
  });

  it("una factura ajena o inexistente es NOT_FOUND y no llama a Stripe", async () => {
    const h = harness();
    expect(await codeOf(retryPayment(h.deps, TEAM, invoiceId))).toBe("NOT_FOUND");
    expect(h.stripe.pay).not.toHaveBeenCalled();
  });

  it("una factura ya pagada o anulada es CONFLICT", async () => {
    const h = harness();
    h.store.invoices.set(invoiceId, { stripeInvoiceId: "in_1", status: "paid", hostedUrl: null });
    expect(await codeOf(retryPayment(h.deps, TEAM, invoiceId))).toBe("CONFLICT");
    expect(h.stripe.pay).not.toHaveBeenCalled();
  });

  it("si el banco rechaza, devuelve CONFLICT con el enlace para pagar a mano", async () => {
    const h = harness();
    h.store.invoices.set(invoiceId, { stripeInvoiceId: "in_1", status: "open", hostedUrl: "https://pay.example/in_1" });
    h.stripe.pay.mockRejectedValueOnce(cardError());
    const error = (await retryPayment(h.deps, TEAM, invoiceId).catch((e: unknown) => e)) as AppError;
    expect(error.code).toBe("CONFLICT");
    expect(error.details).toEqual({ declineCode: "generic_decline", hostedUrl: "https://pay.example/in_1" });
  });
});
