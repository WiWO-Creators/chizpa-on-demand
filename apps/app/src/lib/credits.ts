import "server-only";
import { eq } from "drizzle-orm";
import { schema } from "@chizpa/db";
import { db } from "./db";

const { creditBalances } = schema;

export interface CreditSummary {
  /** Créditos disponibles (con decimales). */
  available: number;
  /** Créditos reservados por trabajos en curso. */
  reserved: number;
}

/**
 * Saldo proyectado del equipo (se lee de `credit_balances`, mantenido por el ledger).
 * @param teamId Equipo.
 */
export async function teamCredits(teamId: string): Promise<CreditSummary> {
  const [row] = await db.select().from(creditBalances).where(eq(creditBalances.teamId, teamId));
  return { available: (row?.availableHundredths ?? 0) / 100, reserved: (row?.reservedHundredths ?? 0) / 100 };
}
