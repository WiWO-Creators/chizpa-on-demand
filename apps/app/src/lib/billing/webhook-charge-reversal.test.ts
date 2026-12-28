/**
 * Reembolsos de cobros de suscripción y disputas contra Postgres real con un
 * Stripe falso. Se omite sin `TEST_DATABASE_URL`.
 */
import { eq } from "drizzle-orm";
import type Stripe from "stripe";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adjust, balanceOf, reconcile } from "@chizpa/credits";
import { createDb, schema, type Database } from "@chizpa/db";
import { handleStripeEvent, type BillingDeps } from "./webhook";

const url = process.env.TEST_DATABASE_URL;
const now = Math.floor(Date.now() / 1000);
const MONTH = 30 * 86_400;

interface Scenario {
  teamId: string;
  customerId: string;
  subscriptionId: string;
  paymentIntent: string;
}

describe.skipIf(!url)("reversión de créditos por reembolsos y disputas", () => {
  let db: Database;
  let deps: BillingDeps;
  const priceId = `price_rev_${crypto.randomUUID().slice(0, 8)}`;
  const teamIds: string[] = [];
  const invoicesByPayment = new Map<string, Stripe.Invoice>();
  const disputes = new Map<string, Stripe.Dispute>();
  let subscriptionFor = new Map<string, Stripe.Subscription>();

  const event = <T>(type: string, object: T) => ({ id: `evt_${crypto.randomUUID()}`, type, data: { object } }) as unknown as Stripe.Event;

  /** Equipo nuevo con su customer y una suscripción falsa en Stripe. */
  async function scenario(): Promise<Scenario> {
    const teamId = crypto.randomUUID();
    const tag = teamId.slice(0, 8);
    const s = { teamId, customerId: `cus_rev_${tag}`, subscriptionId: `sub_rev_${tag}`, paymentIntent: `pi_rev_${tag}` };
    await db.insert(schema.organization).values({ id: teamId, name: "Reversión", slug: `rev-${teamId}`, stripeCustomerId: s.customerId });
    teamIds.push(teamId);
    subscriptionFor.set(
      s.subscriptionId,
      {
        id: s.subscriptionId,
        customer: s.customerId,
        status: "active",
        metadata: { app: "platform", teamId },
        cancel_at: null,
        pause_collection: null,
        items: { data: [{ price: { id: priceId, metadata: {} }, quantity: 1, current_period_start: now, current_period_end: now + MONTH }] },
      } as unknown as Stripe.Subscription,
    );
    return s;
  }

  /** Paga el alta de suscripción (100 créditos) y registra la factura bajo su PaymentIntent. */
  async function paySubscription(s: Scenario, billingReason = "subscription_create") {
    const invoice = {
      id: `in_${s.teamId}`,
      customer: s.customerId,
      billing_reason: billingReason,
      amount_paid: 3900,
      currency: "usd",
      status: "paid",
      number: `N-${s.teamId.slice(0, 6)}`,
      created: now,
      parent: { subscription_details: { subscription: s.subscriptionId } },
      lines: { data: [{ period: { start: now, end: now + MONTH }, parent: { subscription_item_details: { proration: false } } }] },
    } as unknown as Stripe.Invoice;
    invoicesByPayment.set(s.paymentIntent, invoice);
    await handleStripeEvent(deps, event("invoice.paid", invoice));
  }

  /** Top-up de 110 créditos pagado con el PaymentIntent del escenario. */
  async function payTopup(s: Scenario) {
    await handleStripeEvent(
      deps,
      event("checkout.session.completed", {
        id: `cs_${s.teamId}`,
        mode: "payment",
        payment_status: "paid",
        client_reference_id: s.teamId,
        payment_intent: s.paymentIntent,
        metadata: { app: "platform", teamId: s.teamId, kind: "topup", credits: "110" },
      }),
    );
  }

  const available = async (teamId: string) => (await balanceOf(db, teamId)).availableHundredths;
  const charge = (s: Scenario, amount: number, refunded = 0) => ({ id: `ch_${s.teamId}`, payment_intent: s.paymentIntent, amount, amount_refunded: refunded });

  /** Disputa viva en Stripe con el estado dado. */
  function setDispute(s: Scenario, status: string, amount = 3900): Stripe.Dispute {
    const dispute = { id: `dp_${s.teamId}`, status, amount, payment_intent: s.paymentIntent, charge: charge(s, 3900) } as unknown as Stripe.Dispute;
    disputes.set(dispute.id, dispute);
    return dispute;
  }

  beforeAll(async () => {
    db = createDb(url, { max: 5 });
    const [plan] = await db.select().from(schema.plans).where(eq(schema.plans.code, "starter"));
    if (!plan) throw new Error("Falta sembrar los planes (npm run seed -w @chizpa/db)");
    await db.insert(schema.planPrices).values({ planId: plan.id, cadence: "month", currency: "pen", amountMinor: 1, stripePriceId: priceId });
    subscriptionFor = new Map();
    deps = {
      db,
      stripe: {
        subscriptions: { retrieve: async (id: string) => subscriptionFor.get(id) },
        invoicePayments: {
          list: async (params: { payment: { payment_intent: string } }) => {
            const invoice = invoicesByPayment.get(params.payment.payment_intent);
            return { data: invoice ? [{ invoice }] : [] };
          },
        },
        disputes: { retrieve: async (id: string) => disputes.get(id) },
      } as unknown as BillingDeps["stripe"],
    };
  });

  afterAll(async () => {
    await db.delete(schema.planPrices).where(eq(schema.planPrices.stripePriceId, priceId));
    for (const id of teamIds) await db.delete(schema.organization).where(eq(schema.organization.id, id));
    await db.$client.end();
  });

  it("reembolso parcial y total de una suscripción revierte los créditos del periodo una sola vez", async () => {
    const s = await scenario();
    await paySubscription(s);
    expect(await available(s.teamId)).toBe(10_000);
    const partial = event("charge.refunded", charge(s, 3900, 1950));
    await handleStripeEvent(deps, partial);
    await handleStripeEvent(deps, partial);
    expect(await available(s.teamId)).toBe(5_000);
    await handleStripeEvent(deps, event("charge.refunded", charge(s, 3900, 3900)));
    expect(await available(s.teamId)).toBe(0);
    await handleStripeEvent(deps, event("charge.refunded", charge(s, 3900, 3900)));
    expect(await available(s.teamId)).toBe(0);
    expect((await reconcile(db, s.teamId)).ok).toBe(true);
  });

  it("un reembolso de una factura sin créditos (prorrateo) o sin factura no toca el saldo", async () => {
    const s = await scenario();
    await paySubscription(s);
    invoicesByPayment.set(s.paymentIntent, { ...invoicesByPayment.get(s.paymentIntent)!, billing_reason: "subscription_update" } as Stripe.Invoice);
    await handleStripeEvent(deps, event("charge.refunded", charge(s, 3900, 3900)));
    expect(await available(s.teamId)).toBe(10_000);
    invoicesByPayment.delete(s.paymentIntent);
    await handleStripeEvent(deps, event("charge.refunded", charge(s, 3900, 3900)));
    expect(await available(s.teamId)).toBe(10_000);
  });

  it("el reembolso nunca deja el saldo negativo si los créditos ya se gastaron", async () => {
    const s = await scenario();
    await paySubscription(s);
    await adjust(db, { teamId: s.teamId, amountHundredths: -8_000, reason: "consumo simulado", staffId: null });
    await handleStripeEvent(deps, event("charge.refunded", charge(s, 3900, 3900)));
    expect(await available(s.teamId)).toBe(0);
    expect((await reconcile(db, s.teamId)).ok).toBe(true);
  });

  it("disputa de un top-up: se congela al crearse, es idempotente y se restituye al ganarla", async () => {
    const s = await scenario();
    await payTopup(s);
    expect(await available(s.teamId)).toBe(11_000);
    const dispute = setDispute(s, "needs_response");
    await handleStripeEvent(deps, event("charge.dispute.created", dispute));
    await handleStripeEvent(deps, event("charge.dispute.created", dispute));
    await handleStripeEvent(deps, event("charge.dispute.funds_withdrawn", dispute));
    expect(await available(s.teamId)).toBe(0);

    setDispute(s, "won");
    await handleStripeEvent(deps, event("charge.dispute.funds_reinstated", dispute));
    await handleStripeEvent(deps, event("charge.dispute.closed", dispute));
    await handleStripeEvent(deps, event("charge.dispute.closed", dispute));
    expect(await available(s.teamId)).toBe(11_000);
    expect((await reconcile(db, s.teamId)).ok).toBe(true);
  });

  it("disputa perdida deja los créditos revertidos", async () => {
    const s = await scenario();
    await paySubscription(s);
    const dispute = setDispute(s, "needs_response");
    await handleStripeEvent(deps, event("charge.dispute.created", dispute));
    expect(await available(s.teamId)).toBe(0);
    setDispute(s, "lost");
    await handleStripeEvent(deps, event("charge.dispute.closed", dispute));
    expect(await available(s.teamId)).toBe(0);
  });

  it("si la disputa ganada llega antes que su creación, el evento tardío no revierte", async () => {
    const s = await scenario();
    await payTopup(s);
    const dispute = setDispute(s, "won");
    await handleStripeEvent(deps, event("charge.dispute.closed", dispute));
    await handleStripeEvent(deps, event("charge.dispute.created", dispute));
    expect(await available(s.teamId)).toBe(11_000);
  });

  it("disputa con créditos gastados limita al saldo y solo restituye lo revertido", async () => {
    const s = await scenario();
    await payTopup(s);
    await adjust(db, { teamId: s.teamId, amountHundredths: -8_000, reason: "consumo simulado", staffId: null });
    const dispute = setDispute(s, "needs_response");
    await handleStripeEvent(deps, event("charge.dispute.created", dispute));
    expect(await available(s.teamId)).toBe(0);
    setDispute(s, "won");
    await handleStripeEvent(deps, event("charge.dispute.closed", dispute));
    expect(await available(s.teamId)).toBe(3_000);
    expect((await reconcile(db, s.teamId)).ok).toBe(true);
  });

  it("reembolso y disputa sobre el mismo cobro no revierten más de lo otorgado", async () => {
    const s = await scenario();
    await payTopup(s);
    await handleStripeEvent(deps, event("charge.refunded", charge(s, 3900, 1950)));
    expect(await available(s.teamId)).toBe(5_500);
    await handleStripeEvent(deps, event("charge.dispute.created", setDispute(s, "needs_response")));
    expect(await available(s.teamId)).toBe(0);
    await handleStripeEvent(deps, event("charge.refunded", charge(s, 3900, 3900)));
    expect(await available(s.teamId)).toBe(0);
    expect((await reconcile(db, s.teamId)).ok).toBe(true);
  });
});
