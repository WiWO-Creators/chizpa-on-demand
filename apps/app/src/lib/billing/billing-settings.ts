/**
 * Ajustes de cobro configurables por entorno. Puro: recibe las variables ya
 * leídas para poder probarlo sin entorno.
 */
import { type CustomTopupRules, billingPolicy } from "@chizpa/credits";

/** Días por defecto de una pausa de suscripción. */
export const DEFAULT_MAX_PAUSE_DAYS = 90;

export interface BillingSettingsInput {
  BILLING_TOPUP_MIN_USD?: string;
  BILLING_TOPUP_MAX_USD?: string;
  BILLING_TOPUP_STEP_USD?: string;
  BILLING_TOPUP_CREDITS_PER_USD?: string;
  BILLING_MAX_PAUSE_DAYS?: string;
}

export interface BillingSettings {
  topup: CustomTopupRules;
  maxPauseDays: number;
}

/**
 * Entero positivo desde una variable de entorno.
 * @param name Nombre de la variable (para el mensaje).
 * @param raw Valor crudo; vacío usa el valor por defecto.
 * @param fallback Valor por defecto.
 * @throws Error si el valor no es un entero positivo.
 */
function positiveInt(name: string, raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) throw new Error(`${name} debe ser un entero positivo (recibido: ${raw}).`);
  return value;
}

/**
 * Resuelve y valida los ajustes de cobro.
 * @param input Variables de entorno de cobro.
 * @returns Reglas del top-up libre y duración máxima de pausa.
 * @throws Error si algún valor es inválido o el rango del top-up es incoherente.
 */
export function resolveBillingSettings(input: BillingSettingsInput): BillingSettings {
  const defaults = billingPolicy.customTopup;
  const topup: CustomTopupRules = {
    minUsd: positiveInt("BILLING_TOPUP_MIN_USD", input.BILLING_TOPUP_MIN_USD, defaults.minUsd),
    maxUsd: positiveInt("BILLING_TOPUP_MAX_USD", input.BILLING_TOPUP_MAX_USD, defaults.maxUsd),
    stepUsd: positiveInt("BILLING_TOPUP_STEP_USD", input.BILLING_TOPUP_STEP_USD, defaults.stepUsd),
    creditsPerUsd: positiveInt("BILLING_TOPUP_CREDITS_PER_USD", input.BILLING_TOPUP_CREDITS_PER_USD, defaults.creditsPerUsd),
  };
  if (topup.minUsd > topup.maxUsd) throw new Error("BILLING_TOPUP_MIN_USD no puede superar BILLING_TOPUP_MAX_USD.");
  if (topup.minUsd % topup.stepUsd !== 0 || topup.maxUsd % topup.stepUsd !== 0) {
    throw new Error("El mínimo y el máximo del top-up deben ser múltiplos de BILLING_TOPUP_STEP_USD.");
  }
  return { topup, maxPauseDays: positiveInt("BILLING_MAX_PAUSE_DAYS", input.BILLING_MAX_PAUSE_DAYS, DEFAULT_MAX_PAUSE_DAYS) };
}
