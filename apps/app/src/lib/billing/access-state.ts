import { billingPolicy } from "@chizpa/credits";
import type { SubscriptionStatus } from "@chizpa/db/schema";

const DAY_MS = 86_400_000;

/** Foto mínima de la suscripción que necesita la regla de acceso. */
export interface AccessSubscription {
  status: SubscriptionStatus;
  currentPeriodEnd: Date | null;
  cancelAt: Date | null;
  /** Desde cuándo está en `past_due` (el inicio del periodo impago). */
  pastDueSince: Date | null;
}

export type AccessLevel = "full" | "read_only";

export interface AccessState {
  level: AccessLevel;
  /** Estado que explica el acceso; `none` = equipo sin suscripción (plan de prueba). */
  status: SubscriptionStatus | "none";
  /** Fecha relevante: fin del plan cancelado o fin de la gracia de un pago pendiente. */
  endsAt: Date | null;
}

/**
 * Nivel de acceso del equipo según su suscripción (docs/plataforma/08, "Estados
 * de la suscripción y acceso"): `canceled` y `paused` son solo lectura y
 * `past_due` lo es tras la gracia. Sin suscripción (o checkout sin completar)
 * rige el plan de prueba, con acceso completo.
 * @param subscription Suscripción del equipo o null.
 * @param now Instante de evaluación.
 * @returns Nivel de acceso, estado y fecha relevante.
 */
export function evaluateAccess(subscription: AccessSubscription | null, now: Date = new Date()): AccessState {
  if (!subscription || subscription.status === "incomplete") return { level: "full", status: "none", endsAt: null };
  const { status } = subscription;
  switch (status) {
    case "past_due": {
      const graceEnds = subscription.pastDueSince ? new Date(subscription.pastDueSince.getTime() + billingPolicy.pastDueGraceDays * DAY_MS) : null;
      return { level: graceEnds && graceEnds > now ? "full" : "read_only", status, endsAt: graceEnds };
    }
    case "canceled":
      return { level: "read_only", status, endsAt: subscription.cancelAt ?? subscription.currentPeriodEnd };
    case "paused":
      return { level: "read_only", status, endsAt: null };
    default:
      return { level: "full", status, endsAt: null };
  }
}

/**
 * Si la sesión debe mandarse a `/no-subscription`: solo con acceso de lectura
 * y nunca para staff ni impersonación, que necesitan ver la cuenta tal cual.
 * @param access Resultado de `evaluateAccess`.
 * @param actor Quién navega.
 */
export function shouldRedirectToNoSubscription(access: AccessState, actor: { isStaff: boolean; impersonating: boolean }): boolean {
  return access.level === "read_only" && !actor.isStaff && !actor.impersonating;
}
