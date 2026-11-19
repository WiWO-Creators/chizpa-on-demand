/**
 * Ledger de créditos. Invariantes (verificables con `reconcile`):
 * - `available + reserved = Σ remaining` de los grants del equipo.
 * - `Σ amount` de `credit_transactions` = `available` (cada fila registra su
 *   efecto sobre el saldo disponible).
 * Toda operación corre en una transacción con `FOR UPDATE` sobre el saldo.
 */
import { and, asc, eq, gt, isNotNull, lte, sql } from "drizzle-orm";
import type { Database } from "@chizpa/db";
import { schema } from "@chizpa/db";
import { AppError } from "@chizpa/shared";
import { operationCost } from "./amounts";

const { creditBalances, creditCosts, creditGrants, creditReservations, creditTransactions } = schema;

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Executor = Database | Tx;
export type Grant = typeof creditGrants.$inferSelect;
export type Reservation = typeof creditReservations.$inferSelect;
export type GrantSource = Grant["source"];

/** Vigencia por defecto de una reserva antes de liberarse sola. */
export const DEFAULT_RESERVATION_TTL_MS = 30 * 60 * 1000;

export interface Balance {
  availableHundredths: number;
  reservedHundredths: number;
}

/**
 * Bloquea (y crea si falta) la fila de saldo del equipo.
 * @param tx Transacción activa.
 * @param teamId Equipo.
 */
async function lockBalance(tx: Tx, teamId: string): Promise<Balance> {
  await tx.insert(creditBalances).values({ teamId }).onConflictDoNothing();
  const [row] = await tx.select().from(creditBalances).where(eq(creditBalances.teamId, teamId)).for("update");
  if (!row) throw new AppError("INTERNAL", "No se pudo bloquear el saldo del equipo.");
  return { availableHundredths: row.availableHundredths, reservedHundredths: row.reservedHundredths };
}

/**
 * Aplica deltas al saldo bloqueado y devuelve el resultado.
 * @param tx Transacción activa.
 * @param teamId Equipo.
 * @param availableDelta Cambio en disponible.
 * @param reservedDelta Cambio en reservado.
 */
async function applyBalance(tx: Tx, teamId: string, availableDelta: number, reservedDelta: number): Promise<Balance> {
  const [row] = await tx
    .update(creditBalances)
    .set({
      availableHundredths: sql`${creditBalances.availableHundredths} + ${availableDelta}`,
      reservedHundredths: sql`${creditBalances.reservedHundredths} + ${reservedDelta}`,
      updatedAt: new Date(),
    })
    .where(eq(creditBalances.teamId, teamId))
    .returning();
  if (!row) throw new AppError("INTERNAL", "Saldo del equipo inexistente.");
  return { availableHundredths: row.availableHundredths, reservedHundredths: row.reservedHundredths };
}

interface TxEntry {
  teamId: string;
  type: (typeof creditTransactions.$inferInsert)["type"];
  amountHundredths: number;
  balanceAfterHundredths: number;
  grantId?: string;
  reservationId?: string;
  userId?: string | null;
  note?: string;
}

/** Registra un movimiento inmutable del ledger. */
async function record(tx: Tx, entry: TxEntry) {
  await tx.insert(creditTransactions).values(entry);
}

/**
 * Descuenta centésimas de los grants con saldo: primero los que vencen antes
 * (los vencidos con remanente respaldan reservas previas y van primero).
 * @param tx Transacción activa.
 * @param teamId Equipo.
 * @param amount Centésimas a consumir.
 * @throws AppError INTERNAL si los grants no cubren el monto (ledger roto).
 */
async function consumeGrants(tx: Tx, teamId: string, amount: number): Promise<void> {
  if (amount === 0) return;
  const open = await tx
    .select({ id: creditGrants.id, remaining: creditGrants.remainingHundredths })
    .from(creditGrants)
    .where(and(eq(creditGrants.teamId, teamId), gt(creditGrants.remainingHundredths, 0)))
    .orderBy(sql`${creditGrants.expiresAt} asc nulls last`, asc(creditGrants.createdAt))
    .for("update");
  let pending = amount;
  for (const grant of open) {
    if (pending === 0) break;
    const take = Math.min(pending, grant.remaining);
    await tx
      .update(creditGrants)
      .set({ remainingHundredths: grant.remaining - take, updatedAt: new Date() })
      .where(eq(creditGrants.id, grant.id));
    pending -= take;
  }
  if (pending > 0) throw new AppError("INTERNAL", "Los grants no cubren el consumo; revisar la conciliación.", { teamId, pending });
}

export interface GrantInput {
  teamId: string;
  source: GrantSource;
  amountHundredths: number;
  /** Referencia idempotente (`stripe:invoice:in_…`, `daily:2026-11-18`). */
  ref: string;
  expiresAt?: Date | null;
  userId?: string | null;
  note?: string;
}

/**
 * Otorga créditos. Repetir la misma `ref` no duplica el grant.
 * @param db Cliente o transacción.
 * @param input Datos del grant.
 * @returns El grant y si se creó en esta llamada.
 * @throws AppError VALIDATION si el monto no es un entero positivo.
 */
export async function grant(db: Database, input: GrantInput): Promise<{ grant: Grant; created: boolean }> {
  if (!Number.isInteger(input.amountHundredths) || input.amountHundredths <= 0) {
    throw new AppError("VALIDATION", "El monto del grant debe ser un entero positivo de centésimas.");
  }
  return db.transaction(async (tx) => {
    await lockBalance(tx, input.teamId);
    const [created] = await tx
      .insert(creditGrants)
      .values({
        teamId: input.teamId,
        source: input.source,
        grantedHundredths: input.amountHundredths,
        remainingHundredths: input.amountHundredths,
        expiresAt: input.expiresAt ?? null,
        ref: input.ref,
      })
      .onConflictDoNothing()
      .returning();
    if (!created) {
      const [existing] = await tx
        .select()
        .from(creditGrants)
        .where(and(eq(creditGrants.teamId, input.teamId), eq(creditGrants.ref, input.ref)));
      if (!existing) throw new AppError("INTERNAL", "Conflicto de grant sin fila existente.");
      return { grant: existing, created: false };
    }
    const balance = await applyBalance(tx, input.teamId, input.amountHundredths, 0);
    await record(tx, {
      teamId: input.teamId,
      type: "grant",
      amountHundredths: input.amountHundredths,
      balanceAfterHundredths: balance.availableHundredths,
      grantId: created.id,
      userId: input.userId,
      note: input.note ?? input.source,
    });
    return { grant: created, created: true };
  });
}

export interface ReserveInput {
  teamId: string;
  /** Clave de `credit_costs.operation`. */
  operation: string;
  /** Unidades (segundos para video). */
  units?: number;
  multiplier?: number;
  /** Referencia idempotente (`asset:{id}`). */
  ref: string;
  userId?: string | null;
  ttlMs?: number;
}

/**
 * Costo vigente de una operación, sin reservar nada.
 * @param db Cliente.
 * @param operation Clave de `credit_costs.operation`.
 * @param units Unidades (segundos para video).
 * @param multiplier Multiplicador del costo.
 * @returns Centésimas de crédito.
 * @throws AppError NOT_FOUND si la operación no tiene costo activo.
 */
export async function quote(db: Database, operation: string, units = 1, multiplier = 1): Promise<number> {
  const [cost] = await db
    .select({ cost: creditCosts.cost })
    .from(creditCosts)
    .where(and(eq(creditCosts.operation, operation), eq(creditCosts.isActive, true)));
  if (!cost) throw new AppError("NOT_FOUND", `Operación sin costo configurado: ${operation}`);
  return operationCost(cost.cost, units, multiplier);
}

/**
 * Reserva el costo de una operación antes de ejecutarla.
 * @param db Cliente.
 * @param input Operación, unidades y referencia.
 * @returns La reserva (la existente si la `ref` ya se usó).
 * @throws AppError NOT_FOUND si la operación no tiene costo activo.
 * @throws AppError CREDITS_INSUFFICIENT si no alcanza el saldo.
 */
export async function reserve(db: Database, input: ReserveInput): Promise<Reservation> {
  const amount = await quote(db, input.operation, input.units, input.multiplier);

  return db.transaction(async (tx) => {
    const balance = await lockBalance(tx, input.teamId);
    const [existing] = await tx
      .select()
      .from(creditReservations)
      .where(and(eq(creditReservations.teamId, input.teamId), eq(creditReservations.ref, input.ref)));
    if (existing) return existing;
    if (balance.availableHundredths < amount) {
      throw new AppError("CREDITS_INSUFFICIENT", "No tienes créditos suficientes.", {
        requiredHundredths: amount,
        availableHundredths: balance.availableHundredths,
      });
    }
    const [reservation] = await tx
      .insert(creditReservations)
      .values({
        teamId: input.teamId,
        userId: input.userId ?? null,
        operation: input.operation,
        amountHundredths: amount,
        ref: input.ref,
        expiresAt: new Date(Date.now() + (input.ttlMs ?? DEFAULT_RESERVATION_TTL_MS)),
      })
      .returning();
    if (!reservation) throw new AppError("INTERNAL", "No se pudo crear la reserva.");
    const after = await applyBalance(tx, input.teamId, -amount, amount);
    await record(tx, {
      teamId: input.teamId,
      type: "reserve",
      amountHundredths: -amount,
      balanceAfterHundredths: after.availableHundredths,
      reservationId: reservation.id,
      userId: input.userId,
      note: input.operation,
    });
    return reservation;
  });
}

/**
 * Bloquea una reserva para cambiar su estado.
 * @param tx Transacción activa.
 * @param reservationId Reserva.
 * @throws AppError NOT_FOUND si no existe.
 */
async function lockReservation(tx: Tx, reservationId: string): Promise<Reservation> {
  const [row] = await tx.select().from(creditReservations).where(eq(creditReservations.id, reservationId)).for("update");
  if (!row) throw new AppError("NOT_FOUND", "Reserva inexistente.");
  return row;
}

/**
 * Confirma el consumo de una reserva. Si el costo real es menor, devuelve la
 * diferencia al saldo disponible. Idempotente.
 * @param db Cliente.
 * @param reservationId Reserva `held`.
 * @param actualHundredths Costo real (≤ reservado); por defecto el reservado.
 * @returns La reserva capturada.
 * @throws AppError CONFLICT si la reserva ya fue liberada.
 */
export async function capture(db: Database, reservationId: string, actualHundredths?: number): Promise<Reservation> {
  return db.transaction(async (tx) => {
    const current = await lockReservation(tx, reservationId);
    if (current.status === "captured") return current;
    if (current.status === "released") throw new AppError("CONFLICT", "La reserva ya fue liberada.");
    await lockBalance(tx, current.teamId);
    const held = current.amountHundredths;
    const final = Math.max(0, Math.min(held, Math.ceil(actualHundredths ?? held)));
    await consumeGrants(tx, current.teamId, final);
    const after = await applyBalance(tx, current.teamId, held - final, -held);
    const [updated] = await tx
      .update(creditReservations)
      .set({ status: "captured", amountHundredths: final, updatedAt: new Date() })
      .where(eq(creditReservations.id, reservationId))
      .returning();
    await record(tx, {
      teamId: current.teamId,
      type: "capture",
      amountHundredths: held - final,
      balanceAfterHundredths: after.availableHundredths,
      reservationId,
      userId: current.userId,
      note: current.operation,
    });
    return updated ?? current;
  });
}

/**
 * Libera una reserva sin consumir (falló la operación). Idempotente.
 * @param db Cliente.
 * @param reservationId Reserva.
 * @returns La reserva liberada.
 * @throws AppError CONFLICT si ya se capturó.
 */
export async function release(db: Database, reservationId: string): Promise<Reservation> {
  return db.transaction(async (tx) => {
    const current = await lockReservation(tx, reservationId);
    if (current.status === "released") return current;
    if (current.status === "captured") throw new AppError("CONFLICT", "La reserva ya fue capturada.");
    await lockBalance(tx, current.teamId);
    const amount = current.amountHundredths;
    const after = await applyBalance(tx, current.teamId, amount, -amount);
    const [updated] = await tx
      .update(creditReservations)
      .set({ status: "released", updatedAt: new Date() })
      .where(eq(creditReservations.id, reservationId))
      .returning();
    await record(tx, {
      teamId: current.teamId,
      type: "release",
      amountHundredths: amount,
      balanceAfterHundredths: after.availableHundredths,
      reservationId,
      userId: current.userId,
      note: current.operation,
    });
    return updated ?? current;
  });
}

/**
 * Libera reservas vencidas (el trabajo murió sin capturar ni liberar).
 * @param db Cliente.
 * @param now Instante de corte.
 * @returns Cantidad de reservas liberadas.
 */
export async function releaseStale(db: Database, now = new Date()): Promise<number> {
  const stale = await db
    .select({ id: creditReservations.id })
    .from(creditReservations)
    .where(and(eq(creditReservations.status, "held"), lte(creditReservations.expiresAt, now)));
  for (const { id } of stale) await release(db, id);
  return stale.length;
}

/**
 * Vence los grants expirados con saldo. El remanente que respalda reservas en
 * curso se conserva hasta que se capturen o liberen.
 * @param db Cliente.
 * @param now Instante de corte.
 * @returns Centésimas vencidas en total.
 */
export async function expire(db: Database, now = new Date()): Promise<number> {
  const teams = await db
    .selectDistinct({ teamId: creditGrants.teamId })
    .from(creditGrants)
    .where(and(gt(creditGrants.remainingHundredths, 0), isNotNull(creditGrants.expiresAt), lte(creditGrants.expiresAt, now)));
  let total = 0;
  for (const { teamId } of teams) total += await expireTeam(db, teamId, now);
  return total;
}

/**
 * Vence los grants de un equipo.
 * @param db Cliente.
 * @param teamId Equipo.
 * @param now Instante de corte.
 */
async function expireTeam(db: Database, teamId: string, now: Date): Promise<number> {
  return db.transaction(async (tx) => {
    const balance = await lockBalance(tx, teamId);
    const expired = await tx
      .select()
      .from(creditGrants)
      .where(and(eq(creditGrants.teamId, teamId), gt(creditGrants.remainingHundredths, 0), lte(creditGrants.expiresAt, now)))
      .for("update");
    let available = balance.availableHundredths;
    let total = 0;
    for (const item of expired) {
      const cut = Math.min(item.remainingHundredths, available);
      if (cut === 0) continue;
      await tx
        .update(creditGrants)
        .set({ remainingHundredths: item.remainingHundredths - cut, updatedAt: new Date() })
        .where(eq(creditGrants.id, item.id));
      const after = await applyBalance(tx, teamId, -cut, 0);
      available = after.availableHundredths;
      total += cut;
      await record(tx, { teamId, type: "expire", amountHundredths: -cut, balanceAfterHundredths: available, grantId: item.id, note: item.source });
    }
    return total;
  });
}

export interface AdjustInput {
  teamId: string;
  /** Positivo suma (grant `admin`), negativo descuenta. */
  amountHundredths: number;
  reason: string;
  /** Autor del ajuste; null para ajustes automáticos (reembolsos). */
  staffId: string | null;
  /** Idempotencia opcional. */
  ref?: string;
  expiresAt?: Date | null;
}

/**
 * Ajuste manual auditado por staff.
 * @param db Cliente.
 * @param input Monto, motivo y autor.
 * @throws AppError VALIDATION si el monto es 0 o no entero, o falta el motivo.
 * @throws AppError CREDITS_INSUFFICIENT si el descuento supera el disponible.
 */
export async function adjust(db: Database, input: AdjustInput): Promise<void> {
  if (!Number.isInteger(input.amountHundredths) || input.amountHundredths === 0 || !input.reason.trim()) {
    throw new AppError("VALIDATION", "El ajuste requiere un monto entero distinto de 0 y un motivo.");
  }
  if (input.amountHundredths > 0) {
    await grant(db, {
      teamId: input.teamId,
      source: "admin",
      amountHundredths: input.amountHundredths,
      ref: input.ref ?? `adjust:${crypto.randomUUID()}`,
      expiresAt: input.expiresAt ?? null,
      userId: input.staffId,
      note: input.reason,
    });
    return;
  }
  const amount = -input.amountHundredths;
  await db.transaction(async (tx) => {
    const balance = await lockBalance(tx, input.teamId);
    if (balance.availableHundredths < amount) {
      throw new AppError("CREDITS_INSUFFICIENT", "El descuento supera el saldo disponible.");
    }
    await consumeGrants(tx, input.teamId, amount);
    const after = await applyBalance(tx, input.teamId, -amount, 0);
    await record(tx, {
      teamId: input.teamId,
      type: "adjust",
      amountHundredths: -amount,
      balanceAfterHundredths: after.availableHundredths,
      userId: input.staffId,
      note: input.reason,
    });
  });
}

/**
 * Saldo proyectado del equipo.
 * @param db Cliente o transacción.
 * @param teamId Equipo.
 */
export async function balanceOf(db: Executor, teamId: string): Promise<Balance> {
  const [row] = await db.select().from(creditBalances).where(eq(creditBalances.teamId, teamId));
  return { availableHundredths: row?.availableHundredths ?? 0, reservedHundredths: row?.reservedHundredths ?? 0 };
}

export interface Reconciliation {
  ok: boolean;
  balance: Balance;
  grantsRemainingHundredths: number;
  ledgerSumHundredths: number;
}

/**
 * Compara la proyección con los grants y la suma del ledger.
 * @param db Cliente.
 * @param teamId Equipo.
 */
export async function reconcile(db: Database, teamId: string): Promise<Reconciliation> {
  const balance = await balanceOf(db, teamId);
  const [grants] = await db
    .select({ value: sql<string>`coalesce(sum(${creditGrants.remainingHundredths}), 0)` })
    .from(creditGrants)
    .where(eq(creditGrants.teamId, teamId));
  const [ledger] = await db
    .select({ value: sql<string>`coalesce(sum(${creditTransactions.amountHundredths}), 0)` })
    .from(creditTransactions)
    .where(eq(creditTransactions.teamId, teamId));
  const grantsRemainingHundredths = Number(grants?.value ?? 0);
  const ledgerSumHundredths = Number(ledger?.value ?? 0);
  return {
    ok:
      grantsRemainingHundredths === balance.availableHundredths + balance.reservedHundredths &&
      ledgerSumHundredths === balance.availableHundredths,
    balance,
    grantsRemainingHundredths,
    ledgerSumHundredths,
  };
}
