import { type Cadence, billingPolicy } from "./policy";

export interface PlanPosition {
  /** Nivel del plan (mayor = más completo). */
  tier: number;
  cadence: Cadence;
}

export type PlanChangeKind = "none" | "upgrade" | "downgrade";

/**
 * Clasifica un cambio de plan. Un upgrade (más nivel, o mismo nivel con cadencia
 * más larga) se cobra al instante con prorrateo; un downgrade espera al fin del
 * periodo pagado para no recortar lo ya contratado.
 * @param current Plan y cadencia vigentes.
 * @param target Plan y cadencia pedidos.
 * @returns `none` si no hay cambio.
 */
export function classifyPlanChange(current: PlanPosition, target: PlanPosition): PlanChangeKind {
  if (target.tier !== current.tier) return target.tier > current.tier ? "upgrade" : "downgrade";
  const currentMonths = billingPolicy.cadenceMonths[current.cadence];
  const targetMonths = billingPolicy.cadenceMonths[target.cadence];
  if (targetMonths === currentMonths) return "none";
  return targetMonths > currentMonths ? "upgrade" : "downgrade";
}

export type UpgradeCreditPlan = { kind: "none" } | { kind: "allotment" } | { kind: "difference"; credits: number };

export interface UpgradeCreditInput {
  /** Créditos mensuales del plan anterior (incluye los recurrentes extra). */
  previousMonthlyCredits: number;
  /** Créditos mensuales del plan nuevo (incluye los recurrentes extra). */
  nextMonthlyCredits: number;
  /** Si el cambio abrió un periodo de facturación nuevo (cambio de cadencia). */
  periodReset: boolean;
}

/**
 * Créditos que corresponden tras un upgrade inmediato. Con periodo nuevo se
 * otorga el tramo completo del plan nuevo; dentro del mismo periodo, solo la
 * diferencia mensual (el tramo del plan anterior ya fue otorgado).
 * @param input Créditos mensuales antes y después, y si el periodo se reinició.
 * @returns Qué otorgar.
 */
export function planUpgradeCredits(input: UpgradeCreditInput): UpgradeCreditPlan {
  if (input.periodReset) return { kind: "allotment" };
  const credits = input.nextMonthlyCredits - input.previousMonthlyCredits;
  return credits > 0 ? { kind: "difference", credits } : { kind: "none" };
}
