/**
 * Reglas de negocio de créditos y cobro. Los precios y créditos de planes y
 * top-ups fijos viven en la base (`plans`, `plan_prices`, `topup_products`).
 */
export const billingPolicy = {
  /** Créditos del día de prueba y su duración [holo: "Your first day is on us"]. */
  trialCredits: 25,
  trialHours: 24,
  /** Top-up con monto libre: USD por paso, rango y créditos por dólar [holo]. */
  customTopup: { minUsd: 10, maxUsd: 100, stepUsd: 5, creditsPerUsd: 4 },
  topupExpiresAfterDays: 365,
  /** Créditos para cada lado cuando el referido paga su primera factura. */
  referralRewardCredits: 75,
  referralExpiresAfterDays: 365,
  /** Días de acceso completo con la suscripción en `past_due`. */
  pastDueGraceDays: 3,
  /** Meses que dura cada cadencia (los créditos del plan se otorgan por mes). */
  cadenceMonths: { month: 1, quarter: 3, semester: 6, year: 12 },
} as const;

export type Cadence = keyof typeof billingPolicy.cadenceMonths;

/** Reglas del top-up con monto libre; la app puede sobrescribirlas por entorno. */
export interface CustomTopupRules {
  minUsd: number;
  maxUsd: number;
  stepUsd: number;
  creditsPerUsd: number;
}

/**
 * Créditos de un top-up con monto libre.
 * @param usd Monto en dólares.
 * @param rules Rango, paso y créditos por dólar; por defecto los de `billingPolicy`.
 * @returns Créditos a otorgar.
 * @throws RangeError si el monto no respeta rango o paso.
 */
export function customTopupCredits(usd: number, rules: CustomTopupRules = billingPolicy.customTopup): number {
  const { minUsd, maxUsd, stepUsd, creditsPerUsd } = rules;
  if (!Number.isInteger(usd) || usd < minUsd || usd > maxUsd || usd % stepUsd !== 0) {
    throw new RangeError(`Monto de top-up inválido: ${usd}`);
  }
  return usd * creditsPerUsd;
}

/**
 * Suma meses en UTC conservando el día cuando existe (31 ene + 1 = 28/29 feb).
 * @param date Fecha base.
 * @param months Meses a sumar.
 */
export function addMonths(date: Date, months: number): Date {
  const result = new Date(date.getTime());
  const day = result.getUTCDate();
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
  result.setUTCDate(Math.min(day, lastDay));
  return result;
}

export interface PlanAllotment {
  /** Índice del mes dentro del periodo (0 = primer mes). */
  monthIndex: number;
  startsAt: Date;
  expiresAt: Date;
}

/**
 * Tramo mensual de créditos del plan vigente en `now` dentro del periodo
 * facturado. Con rollover los créditos duran un mes extra [holo: Scale].
 * @param periodStart Inicio del periodo de Stripe.
 * @param periodEnd Fin del periodo de Stripe.
 * @param now Instante evaluado.
 * @param rollover Si el plan acumula créditos un mes.
 * @returns El tramo, o null si `now` está fuera del periodo.
 */
export function planAllotmentAt(periodStart: Date, periodEnd: Date, now: Date, rollover: boolean): PlanAllotment | null {
  if (now < periodStart || now >= periodEnd) return null;
  let monthIndex = 0;
  while (addMonths(periodStart, monthIndex + 1) <= now) monthIndex += 1;
  const startsAt = addMonths(periodStart, monthIndex);
  const monthEnd = addMonths(periodStart, monthIndex + 1);
  const end = monthEnd < periodEnd ? monthEnd : periodEnd;
  return { monthIndex, startsAt, expiresAt: rollover ? addMonths(end, 1) : end };
}
