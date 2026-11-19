import "server-only";
/**
 * Auditoría de impersonación. El staff registra el motivo antes de pedir la
 * sesión, y el hook de creación de sesión de Better Auth rechaza cualquier
 * sesión impersonada sin un registro pendiente y reciente: no hay forma de
 * impersonar sin dejar rastro, ni siquiera llamando directo a `/api/auth/admin/*`.
 */
import { and, desc, eq, gt, isNull } from "drizzle-orm";
import { schema } from "@chizpa/db";
import { db } from "./db";

const { impersonationLog } = schema;

/** Ventana para que el registro pendiente se convierta en sesión. */
const PENDING_WINDOW_MS = 60_000;
/** Duración máxima de una sesión impersonada, en segundos. */
export const IMPERSONATION_SECONDS = 30 * 60;

/**
 * Deja el motivo registrado antes de crear la sesión.
 * @param staffUserId Staff que impersona.
 * @param targetUserId Usuario impersonado.
 * @param reason Motivo obligatorio (ticket, soporte).
 * @returns Id del registro.
 */
export async function logImpersonationStart(staffUserId: string, targetUserId: string, reason: string): Promise<string> {
  const id = crypto.randomUUID();
  await db.insert(impersonationLog).values({ id, staffUserId, targetUserId, reason });
  return id;
}

/**
 * Registro pendiente (sin sesión asociada) de los últimos segundos.
 * @param staffUserId Staff.
 * @param targetUserId Usuario impersonado.
 */
export async function pendingImpersonation(staffUserId: string, targetUserId: string): Promise<string | null> {
  const [row] = await db
    .select({ id: impersonationLog.id })
    .from(impersonationLog)
    .where(
      and(
        eq(impersonationLog.staffUserId, staffUserId),
        eq(impersonationLog.targetUserId, targetUserId),
        isNull(impersonationLog.sessionId),
        isNull(impersonationLog.endedAt),
        gt(impersonationLog.startedAt, new Date(Date.now() - PENDING_WINDOW_MS)),
      ),
    )
    .orderBy(desc(impersonationLog.startedAt))
    .limit(1);
  return row?.id ?? null;
}

/**
 * Asocia la sesión recién creada al registro pendiente.
 * @param staffUserId Staff.
 * @param targetUserId Usuario impersonado.
 * @param sessionId Sesión impersonada.
 */
export async function attachImpersonationSession(staffUserId: string, targetUserId: string, sessionId: string): Promise<void> {
  const pending = await pendingImpersonation(staffUserId, targetUserId);
  if (pending) await db.update(impersonationLog).set({ sessionId }).where(eq(impersonationLog.id, pending));
}

/**
 * Cierra un registro que no llegó a tener sesión (la impersonación falló).
 * @param logId Registro pendiente.
 */
export async function cancelImpersonationLog(logId: string): Promise<void> {
  await db
    .update(impersonationLog)
    .set({ endedAt: new Date() })
    .where(and(eq(impersonationLog.id, logId), isNull(impersonationLog.sessionId)));
}

/**
 * Cierra el registro de una sesión impersonada.
 * @param sessionId Sesión que termina.
 */
export async function logImpersonationEnd(sessionId: string): Promise<void> {
  await db
    .update(impersonationLog)
    .set({ endedAt: new Date() })
    .where(and(eq(impersonationLog.sessionId, sessionId), isNull(impersonationLog.endedAt)));
}
