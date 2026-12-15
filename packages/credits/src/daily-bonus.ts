import { and, eq, gt, inArray } from "drizzle-orm";
import type { Database } from "@chizpa/db";
import { schema } from "@chizpa/db";
import { HUNDREDTHS } from "./amounts";
import { grant } from "./ledger";
import { grantableSubscriptionSql } from "./plan-grants";

const { plans, subscriptions } = schema;

/** Estados de suscripción que siguen recibiendo el bonus diario. */
const BONUS_STATUSES = ["active", "trialing", "past_due"] as const;

const DAY_MS = 86_400_000;

export interface DailyBonusWindow {
  /** Referencia idempotente `daily:AAAA-MM-DD` (día UTC). */
  ref: string;
  /** Fin del día UTC: el bonus vence a las 24 h de su día. */
  expiresAt: Date;
}

/**
 * Referencia idempotente y vencimiento del bonus del día UTC de `now`.
 * @param now Instante evaluado.
 * @returns Referencia `daily:AAAA-MM-DD` y el fin de ese día.
 */
export function dailyBonusWindow(now: Date): DailyBonusWindow {
  const dayStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return { ref: `daily:${new Date(dayStart).toISOString().slice(0, 10)}`, expiresAt: new Date(dayStart + DAY_MS) };
}

/**
 * Otorga el bonus diario a cada equipo con suscripción vigente cuyo plan lo
 * define (`plans.daily_bonus_credits`, configurable en la base). Idempotente
 * por equipo y día: repetir la tarea el mismo día no duplica créditos. Las
 * suscripciones pausadas o con el periodo sin pagar no reciben bonus.
 * @param db Cliente.
 * @param now Instante evaluado.
 * @returns Cantidad de grants creados.
 */
export async function grantDailyBonuses(db: Database, now = new Date()): Promise<number> {
  const { ref, expiresAt } = dailyBonusWindow(now);
  const rows = await db
    .select({ teamId: subscriptions.teamId, credits: plans.dailyBonusCredits, plan: plans.name })
    .from(subscriptions)
    .innerJoin(plans, eq(plans.id, subscriptions.planId))
    .where(and(inArray(subscriptions.status, [...BONUS_STATUSES]), gt(plans.dailyBonusCredits, 0), grantableSubscriptionSql));
  let created = 0;
  for (const row of rows) {
    const result = await grant(db, {
      teamId: row.teamId,
      source: "daily_bonus",
      amountHundredths: row.credits * HUNDREDTHS,
      ref,
      expiresAt,
      note: `Bonus diario · ${row.plan}`,
    });
    if (result.created) created += 1;
  }
  return created;
}
