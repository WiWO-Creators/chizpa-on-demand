/**
 * Integración del webhook contra Postgres real con un Stripe falso. Se omite
 * sin `TEST_DATABASE_URL`.
 */
import { eq } from "drizzle-orm";
import type Stripe from "stripe";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { balanceOf, reconcile } from "@chizpa/credits";
import { createDb, schema, type Database } from "@chizpa/db";
import { claimEvent, handleStripeEvent, type BillingDeps } from "./webhook";

const url = process.env.TEST_DATABASE_URL;
const now = Math.floor(Date.now() / 1000);
const MONTH = 30 * 86_400;

describe.skipIf(!url)("webhook de Stripe", () => {
  let db: Database;
  let deps: BillingDeps;
  let planId: string;
  const teamId = crypto.randomUUID();
  const referrerId = crypto.randomUUID();
  const customerId = `cus_test_${teamId.slice(0, 8)}`;
  const priceId = `price_test_${teamId.slice(0, 8)}`;
  const subscriptionId = `sub_test_${teamId.slice(0, 8)}`;
  let subscription: Stripe.Subscription;

  /** Evento mínimo con el objeto dado. */
  function event<T>(type: string, object: T): Stripe.Event {
    return { id: `evt_${crypto.randomUUID()}`, type, data: { object } } as unknown as Stripe.Event;
  }

  /** Suscripción de Stripe falsa con el precio de prueba. */
  function fakeSubscription(overrides: Partial<Stripe.Subscription> = {}): Stripe.Subscription {
    return {
      id: subscriptionId,
      customer: customerId,
      status: "active",
      metadata: { app: "platform", teamId },
      cancel_at: null,
      pause_collection: null,
      items: {
        data: [{ price: { id: priceId, metadata: {} }, quantity: 1, current_period_start: now, current_period_end: now + MONTH }],
      },
      ...overrides,
    } as unknown as Stripe.Subscription;
  }

  beforeAll(async () => {
    db = createDb(url, { max: 5 });
    await db.insert(schema.organization).values([
      { id: teamId, name: "Webhook", slug: `webhook-${teamId}`, stripeCustomerId: customerId },
      { id: referrerId, name: "Referente", slug: `ref-${referrerId}` },
    ]);
    await db.insert(schema.referrals).values({ referrerTeamId: referrerId, referredTeamId: teamId });
    const [plan] = await db.select().from(schema.plans).where(eq(schema.plans.code, "starter"));
    if (!plan) throw new Error("Falta sembrar los planes (npm run seed -w @chizpa/db)");
    planId = plan.id;
    await db.insert(schema.planPrices).values({ planId, cadence: "month", currency: "clp", amountMinor: 1, stripePriceId: priceId });
    subscription = fakeSubscription();
    deps = { db, stripe: { subscriptions: { retrieve: async () => subscription } } as unknown as BillingDeps["stripe"] };
  });

  afterAll(async () => {
    await db.delete(schema.planPrices).where(eq(schema.planPrices.stripePriceId, priceId));
    await db.delete(schema.organization).where(eq(schema.organization.id, teamId));
    await db.delete(schema.organization).where(eq(schema.organization.id, referrerId));
    await db.$client.end();
  });

  it("claimEvent deduplica por ID", async () => {
    const evt = event("ping", { id: "obj" });
    expect(await claimEvent(db, evt)).toBe(true);
    expect(await claimEvent(db, evt)).toBe(false);
    await db.delete(schema.stripeEvents).where(eq(schema.stripeEvents.id, evt.id));
  });

  it("ignora checkouts que no son de la plataforma", async () => {
    await handleStripeEvent(deps, event("checkout.session.completed", { id: "cs_site", mode: "payment", metadata: { app: "site" } }));
    expect((await balanceOf(db, teamId)).availableHundredths).toBe(0);
  });

  it("top-up pagado otorga créditos una sola vez", async () => {
    const session = {
      id: "cs_topup",
      mode: "payment",
      payment_status: "paid",
      client_reference_id: teamId,
      payment_intent: `pi_${teamId}`,
      metadata: { app: "platform", teamId, kind: "topup", credits: "110" },
    };
    await handleStripeEvent(deps, event("checkout.session.completed", session));
    await handleStripeEvent(deps, event("checkout.session.completed", session));
    expect((await balanceOf(db, teamId)).availableHundredths).toBe(11_000);
  });

  it("invoice.paid de alta sincroniza el plan, otorga créditos y premia al referido", async () => {
    const invoice = {
      id: `in_${teamId}`,
      customer: customerId,
      billing_reason: "subscription_create",
      amount_paid: 3900,
      currency: "usd",
      status: "paid",
      number: "TEST-0001",
      created: now,
      parent: { subscription_details: { subscription: subscriptionId } },
      lines: { data: [{ period: { start: now, end: now + MONTH }, parent: { subscription_item_details: { proration: false } } }] },
    };
    await handleStripeEvent(deps, event("invoice.paid", invoice));
    await handleStripeEvent(deps, event("invoice.paid", invoice));

    const [row] = await db.select().from(schema.subscriptions).where(eq(schema.subscriptions.teamId, teamId));
    expect(row).toMatchObject({ status: "active", planId, cadence: "month", stripeSubscriptionId: subscriptionId });
    expect(row?.paidPeriodStart).toBeInstanceOf(Date);
    expect(row?.paidPeriodStart?.getTime()).toBe(row?.currentPeriodStart?.getTime());
    // 110 del top-up + 100 del plan Starter + 75 del referido.
    expect((await balanceOf(db, teamId)).availableHundredths).toBe(28_500);
    expect((await balanceOf(db, referrerId)).availableHundredths).toBe(7_500);
    const saved = await db.select().from(schema.invoices).where(eq(schema.invoices.teamId, teamId));
    expect(saved).toHaveLength(1);
  });

  it("una factura de un periodo anterior no marca como pagado el periodo vivo ni otorga créditos", async () => {
    const before = await db.select().from(schema.subscriptions).where(eq(schema.subscriptions.teamId, teamId));
    const balance = (await balanceOf(db, teamId)).availableHundredths;
    const stale = {
      id: `in_stale_${teamId}`,
      customer: customerId,
      billing_reason: "subscription_cycle",
      amount_paid: 3900,
      currency: "usd",
      status: "paid",
      number: "TEST-0000",
      created: now - MONTH,
      parent: { subscription_details: { subscription: subscriptionId } },
      lines: { data: [{ period: { start: now - MONTH, end: now }, parent: { subscription_item_details: { proration: false } } }] },
    };
    await handleStripeEvent(deps, event("invoice.paid", stale));
    const [row] = await db.select().from(schema.subscriptions).where(eq(schema.subscriptions.teamId, teamId));
    expect(row?.paidPeriodStart?.getTime()).toBe(before[0]?.paidPeriodStart?.getTime());
    expect((await balanceOf(db, teamId)).availableHundredths).toBe(balance);
  });

  it("la liberación de un schedule viejo no limpia el downgrade agendado por el nuevo", async () => {
    await db
      .update(schema.subscriptions)
      .set({ pendingPlanId: planId, pendingCadence: "month", pendingScheduleId: "sub_sched_new" })
      .where(eq(schema.subscriptions.teamId, teamId));
    await handleStripeEvent(deps, event("subscription_schedule.released", { id: "sub_sched_old", released_subscription: subscriptionId }));
    let [row] = await db.select().from(schema.subscriptions).where(eq(schema.subscriptions.teamId, teamId));
    expect(row).toMatchObject({ pendingPlanId: planId, pendingScheduleId: "sub_sched_new" });
    await handleStripeEvent(deps, event("subscription_schedule.released", { id: "sub_sched_new", released_subscription: subscriptionId }));
    [row] = await db.select().from(schema.subscriptions).where(eq(schema.subscriptions.teamId, teamId));
    expect(row).toMatchObject({ pendingPlanId: null, pendingCadence: null, pendingScheduleId: null });
  });

  it("cancelación al fin de periodo y baja", async () => {
    subscription = fakeSubscription({ cancel_at: now + MONTH });
    await handleStripeEvent(deps, event("customer.subscription.updated", subscription));
    let [row] = await db.select().from(schema.subscriptions).where(eq(schema.subscriptions.teamId, teamId));
    expect(row?.cancelAt).toBeInstanceOf(Date);
    subscription = fakeSubscription({ status: "canceled" });
    await handleStripeEvent(deps, event("customer.subscription.deleted", subscription));
    [row] = await db.select().from(schema.subscriptions).where(eq(schema.subscriptions.teamId, teamId));
    expect(row?.status).toBe("canceled");
  });

  it("un evento de suscripción tardío no pisa el estado vigente de Stripe", async () => {
    subscription = fakeSubscription({ status: "active" });
    await handleStripeEvent(deps, event("customer.subscription.updated", fakeSubscription({ status: "past_due" })));
    const [row] = await db.select().from(schema.subscriptions).where(eq(schema.subscriptions.teamId, teamId));
    expect(row?.status).toBe("active");
  });

  it("si Stripe ya no tiene la suscripción se sincroniza la del evento; otros fallos se propagan", async () => {
    const missing = { stripe: { subscriptions: { retrieve: async () => Promise.reject(Object.assign(new Error("gone"), { code: "resource_missing" })) } } };
    await handleStripeEvent({ ...deps, ...missing } as unknown as BillingDeps, event("customer.subscription.deleted", fakeSubscription({ status: "canceled" })));
    const [row] = await db.select().from(schema.subscriptions).where(eq(schema.subscriptions.teamId, teamId));
    expect(row?.status).toBe("canceled");
    const down = { stripe: { subscriptions: { retrieve: async () => Promise.reject(new Error("timeout")) } } };
    await expect(
      handleStripeEvent({ ...deps, ...down } as unknown as BillingDeps, event("customer.subscription.updated", fakeSubscription())),
    ).rejects.toThrow("timeout");
  });

  it("reembolsos parciales acumulados descuentan solo la diferencia", async () => {
    const charge = { id: "ch_1", payment_intent: `pi_${teamId}`, amount: 2500, amount_refunded: 1250 };
    await handleStripeEvent(deps, event("charge.refunded", charge));
    expect((await balanceOf(db, teamId)).availableHundredths).toBe(28_500 - 5_500);
    await handleStripeEvent(deps, event("charge.refunded", { ...charge, amount_refunded: 2500 }));
    expect((await balanceOf(db, teamId)).availableHundredths).toBe(28_500 - 11_000);
    expect((await reconcile(db, teamId)).ok).toBe(true);
  });
});
