/**
 * Acceso del equipo según su suscripción (docs/plataforma/08, "Estados de la
 * suscripción y acceso"). La regla es pura (`evaluateAccess`); `teamAccessState`
 * la aplica sobre la DB y `assertTeamWritable` es el candado de las mutaciones
 * (API de la app y agente).
 */
import { eq } from "drizzle-orm";
import type { Database } from "@chizpa/db";
import { schema } from "@chizpa/db";
import { AppError } from "@chizpa/shared";
import { billingPolicy } from "./policy";

const { subscriptions } = schema;
type SubscriptionStatus = typeof subscriptions.$inferSelect.status;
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
 * Nivel de acceso del equipo: `canceled` y `paused` son solo lectura y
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
 * Nivel de acceso actual de un equipo. `pastDueSince` se aproxima con el
 * inicio del periodo (o la última actualización), porque el esquema no guarda
 * cuándo empezó el impago.
 * @param db Cliente.
 * @param teamId Equipo.
 * @param now Instante de evaluación.
 */
export async function teamAccessState(db: Database, teamId: string, now: Date = new Date()): Promise<AccessState> {
  const [row] = await db
    .select({
      status: subscriptions.status,
      currentPeriodStart: subscriptions.currentPeriodStart,
      currentPeriodEnd: subscriptions.currentPeriodEnd,
      cancelAt: subscriptions.cancelAt,
      updatedAt: subscriptions.updatedAt,
    })
    .from(subscriptions)
    .where(eq(subscriptions.teamId, teamId));
  if (!row) return evaluateAccess(null, now);
  return evaluateAccess(
    { status: row.status, currentPeriodEnd: row.currentPeriodEnd, cancelAt: row.cancelAt, pastDueSince: row.currentPeriodStart ?? row.updatedAt },
    now,
  );
}

/**
 * Rechaza la acción si el equipo está en solo lectura.
 * @param access Resultado de `evaluateAccess`.
 * @throws AppError SUBSCRIPTION_READ_ONLY con el estado y la fecha en `details`.
 */
export function assertWritable(access: AccessState): void {
  if (access.level === "full") return;
  throw new AppError("SUBSCRIPTION_READ_ONLY", "Tu plan está en solo lectura. Reactívalo para seguir creando.", {
    status: access.status,
    endsAt: access.endsAt?.toISOString() ?? null,
  });
}

/**
 * Candado de mutaciones: consulta el acceso del equipo y rechaza si es de solo lectura.
 * @param db Cliente.
 * @param teamId Equipo.
 * @throws AppError SUBSCRIPTION_READ_ONLY.
 */
export async function assertTeamWritable(db: Database, teamId: string): Promise<void> {
  assertWritable(await teamAccessState(db, teamId));
}
