import "server-only";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { billingPolicy, customTopupCredits } from "@chizpa/credits";
import { schema } from "@chizpa/db";
import { AppError } from "@chizpa/shared";
import { db } from "../db";
import { env } from "../env";
import { STRIPE_APP, stripe } from "./stripe";

const { organization, planPrices, plans, subscriptions, topupProducts } = schema;

export const cadences = ["month", "quarter", "semester", "year"] as const;

export const subscriptionCheckoutSchema = z.object({
  plan: z.string().min(1).max(32),
  cadence: z.enum(cadences),
});

export const topupCheckoutSchema = z.union([
  z.object({ productId: z.uuid() }),
  z.object({ amountUsd: z.number().int() }),
]);

/**
 * Customer de Stripe del equipo (lo crea la primera vez).
 * @param teamId Equipo.
 * @param email Email de quien paga, para el recibo.
 */
export async function ensureCustomer(teamId: string, email: string): Promise<string> {
  const [team] = await db.select().from(organization).where(eq(organization.id, teamId));
  if (!team) throw new AppError("NOT_FOUND", "Equipo inexistente.");
  if (team.stripeCustomerId) return team.stripeCustomerId;
  const customer = await stripe().customers.create(
    { email, name: team.name, metadata: { teamId, app: STRIPE_APP } },
    { idempotencyKey: `customer:${teamId}` },
  );
  await db.update(organization).set({ stripeCustomerId: customer.id }).where(eq(organization.id, teamId));
  return customer.id;
}

/** URL absoluta de la app. */
const appUrl = (path: string) => new URL(path, env().APP_URL).toString();

/**
 * Checkout de suscripción a un plan y cadencia.
 * @param teamId Equipo que paga.
 * @param email Email del pagador.
 * @param input Plan y cadencia.
 * @param userId Quien inicia el pago; viaja en los metadatos para atribuir el evento de activación.
 * @returns URL de Stripe Checkout.
 * @throws AppError NOT_FOUND si el plan no tiene precio activo en Stripe.
 * @throws AppError CONFLICT si el equipo ya tiene una suscripción vigente.
 */
export async function createSubscriptionCheckout(
  teamId: string,
  email: string,
  input: z.infer<typeof subscriptionCheckoutSchema>,
  userId?: string,
): Promise<string> {
  const [price] = await db
    .select({ stripePriceId: planPrices.stripePriceId })
    .from(planPrices)
    .innerJoin(plans, eq(plans.id, planPrices.planId))
    .where(and(eq(plans.code, input.plan), eq(planPrices.cadence, input.cadence), eq(planPrices.isActive, true), eq(plans.isActive, true)));
  if (!price?.stripePriceId) throw new AppError("NOT_FOUND", "Ese plan no está disponible para la cadencia elegida.");
  const [current] = await db.select({ status: subscriptions.status }).from(subscriptions).where(eq(subscriptions.teamId, teamId));
  if (current && current.status !== "canceled" && current.status !== "incomplete") {
    throw new AppError("CONFLICT", "El equipo ya tiene una suscripción; cámbiala desde la configuración.");
  }
  const customer = await ensureCustomer(teamId, email);
  const session = await stripe().checkout.sessions.create({
    mode: "subscription",
    customer,
    client_reference_id: teamId,
    line_items: [{ price: price.stripePriceId, quantity: 1 }],
    allow_promotion_codes: true,
    automatic_tax: { enabled: true },
    customer_update: { address: "auto", name: "auto" },
    metadata: { app: STRIPE_APP, teamId, kind: "subscription", ...(userId ? { userId } : {}) },
    subscription_data: { metadata: { app: STRIPE_APP, teamId } },
    success_url: appUrl("/billing/success?session_id={CHECKOUT_SESSION_ID}"),
    cancel_url: appUrl("/billing/upgrade"),
  });
  if (!session.url) throw new AppError("PROVIDER_FAILED", "Stripe no devolvió la URL de pago.");
  return session.url;
}

/**
 * Créditos y precio de un top-up fijo o con monto libre.
 * @param input Producto o monto en USD.
 * @throws AppError VALIDATION si el monto no es válido; NOT_FOUND si el producto no existe.
 */
async function resolveTopup(input: z.infer<typeof topupCheckoutSchema>) {
  if ("amountUsd" in input) {
    try {
      return { credits: customTopupCredits(input.amountUsd), amountMinor: input.amountUsd * 100, stripePriceId: null };
    } catch {
      throw new AppError("VALIDATION", "Monto fuera de rango.", billingPolicy.customTopup);
    }
  }
  const [product] = await db
    .select()
    .from(topupProducts)
    .where(and(eq(topupProducts.id, input.productId), eq(topupProducts.isActive, true)));
  if (!product) throw new AppError("NOT_FOUND", "Paquete de créditos inexistente.");
  return product;
}

/**
 * Checkout de pago único para comprar créditos.
 * @param teamId Equipo.
 * @param email Email del pagador.
 * @param input Producto o monto libre.
 * @param productName Nombre visible en el checkout (traducido).
 * @returns URL de Stripe Checkout.
 */
export async function createTopupCheckout(
  teamId: string,
  email: string,
  input: z.infer<typeof topupCheckoutSchema>,
  productName: string,
): Promise<string> {
  const topup = await resolveTopup(input);
  const customer = await ensureCustomer(teamId, email);
  const lineItem = topup.stripePriceId
    ? { price: topup.stripePriceId, quantity: 1 }
    : { price_data: { currency: "usd", unit_amount: topup.amountMinor, product_data: { name: productName } }, quantity: 1 };
  const session = await stripe().checkout.sessions.create({
    mode: "payment",
    customer,
    client_reference_id: teamId,
    line_items: [lineItem],
    automatic_tax: { enabled: true },
    customer_update: { address: "auto", name: "auto" },
    invoice_creation: { enabled: true },
    metadata: { app: STRIPE_APP, teamId, kind: "topup", credits: String(topup.credits) },
    payment_intent_data: { metadata: { app: STRIPE_APP, teamId, kind: "topup" } },
    success_url: appUrl("/billing/success?session_id={CHECKOUT_SESSION_ID}"),
    cancel_url: appUrl("/billing/credits"),
  });
  if (!session.url) throw new AppError("PROVIDER_FAILED", "Stripe no devolvió la URL de pago.");
  return session.url;
}

/**
 * Sesión del Customer Portal (método de pago, facturas, cancelar).
 * @param teamId Equipo.
 * @param returnPath Ruta a la que vuelve el usuario.
 * @throws AppError NOT_FOUND si el equipo nunca pagó.
 */
export async function createPortalSession(teamId: string, returnPath: string): Promise<string> {
  const [team] = await db.select({ customer: organization.stripeCustomerId }).from(organization).where(eq(organization.id, teamId));
  if (!team?.customer) throw new AppError("NOT_FOUND", "El equipo todavía no tiene datos de facturación.");
  const session = await stripe().billingPortal.sessions.create({ customer: team.customer, return_url: appUrl(returnPath) });
  return session.url;
}
