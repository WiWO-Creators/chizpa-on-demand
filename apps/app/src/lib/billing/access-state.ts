import type { AccessState } from "@chizpa/credits";

export type { AccessLevel, AccessState, AccessSubscription } from "@chizpa/credits";

/**
 * Si la sesión debe mandarse a `/no-subscription`: solo con acceso de lectura
 * y nunca para staff ni impersonación, que necesitan ver la cuenta tal cual.
 * La regla de acceso (`evaluateAccess`) vive en `@chizpa/credits`, compartida con el agente.
 * @param access Resultado de `evaluateAccess`.
 * @param actor Quién navega.
 */
export function shouldRedirectToNoSubscription(access: AccessState, actor: { isStaff: boolean; impersonating: boolean }): boolean {
  return access.level === "read_only" && !actor.isStaff && !actor.impersonating;
}
