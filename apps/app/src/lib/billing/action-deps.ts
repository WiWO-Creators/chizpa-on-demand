import "server-only";
import { billingSettings } from "./settings";
import type { ActionDeps } from "./subscription-actions";
import { subscriptionStore } from "./subscription-store";
import { stripe } from "./stripe";

/**
 * Dependencias reales de las acciones de suscripción.
 * @throws AppError PROVIDER_FAILED si Stripe no está configurado.
 */
export function actionDeps(): ActionDeps {
  return { stripe: stripe(), store: subscriptionStore(), maxPauseDays: billingSettings().maxPauseDays };
}
