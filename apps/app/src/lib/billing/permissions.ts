/**
 * Quién puede hacer qué en el cobro del equipo. Puro para poder probarlo y
 * reutilizarlo en el servidor y en la UI.
 */
import type { TeamRole } from "../access";

export const billingActions = [
  "checkout",
  "topup",
  "portal",
  "change-plan",
  "preview-plan-change",
  "cancel-pending-change",
  "cancel",
  "reactivate",
  "pause",
  "resume",
  "retry-payment",
  "view-invoices",
] as const;

export type BillingAction = (typeof billingActions)[number];

/**
 * Reglas por acción. Todo lo que mueve dinero o cambia el contrato es solo del
 * dueño; los administradores pueden ver facturas y reintentar un cobro vencido
 * (no cambia el plan ni abre un gasto nuevo).
 */
const ROLES_BY_ACTION: Record<BillingAction, readonly TeamRole[]> = {
  checkout: ["owner"],
  topup: ["owner"],
  portal: ["owner"],
  "change-plan": ["owner"],
  "preview-plan-change": ["owner"],
  "cancel-pending-change": ["owner"],
  cancel: ["owner"],
  reactivate: ["owner"],
  pause: ["owner"],
  resume: ["owner"],
  "retry-payment": ["owner", "admin"],
  "view-invoices": ["owner", "admin"],
};

/**
 * Roles autorizados para una acción de cobro.
 * @param action Acción.
 */
export function rolesFor(action: BillingAction): TeamRole[] {
  return [...ROLES_BY_ACTION[action]];
}

/**
 * Si un rol puede ejecutar la acción.
 * @param role Rol del usuario en el equipo.
 * @param action Acción de cobro.
 */
export function canBilling(role: TeamRole, action: BillingAction): boolean {
  return ROLES_BY_ACTION[action].includes(role);
}

/**
 * Convierte el segmento de la URL en una acción conocida.
 * @param value Segmento `[action]`.
 * @returns La acción o null si no existe.
 */
export function parseBillingAction(value: string): BillingAction | null {
  return (billingActions as readonly string[]).includes(value) ? (value as BillingAction) : null;
}
