import "server-only";
import { env } from "../env";
import { type BillingSettings, resolveBillingSettings } from "./billing-settings";

/**
 * Ajustes de cobro vigentes (top-up libre y pausa máxima) leídos del entorno.
 * @throws Error si las variables `BILLING_*` son inválidas.
 */
export function billingSettings(): BillingSettings {
  return resolveBillingSettings(env());
}
