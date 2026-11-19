import "server-only";
import { and, count, desc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { schema } from "@chizpa/db";
import { NOTIFICATION_KINDS, type NotificationItem, type NotificationKind, type NotificationPayload } from "@chizpa/shared";
import { db } from "./db";

const { notifications } = schema;

/** Cuántas notificaciones recientes muestra la campana. */
const NOTIFICATION_PAGE = 30;

export const markSeenSchema = z.object({
  /** Sin ids marca todas como vistas. */
  ids: z.array(z.uuid()).max(NOTIFICATION_PAGE).optional(),
});
export type MarkSeenInput = z.infer<typeof markSeenSchema>;

/**
 * Notificaciones recientes del usuario y el total sin ver.
 * Ignora tipos desconocidos (filas de versiones futuras o pasadas).
 * @param userId Usuario autenticado.
 */
export async function listNotifications(userId: string): Promise<{ items: NotificationItem[]; unread: number }> {
  const [rows, [unread]] = await Promise.all([
    db.select().from(notifications).where(eq(notifications.userId, userId)).orderBy(desc(notifications.createdAt)).limit(NOTIFICATION_PAGE),
    db
      .select({ value: count() })
      .from(notifications)
      .where(and(eq(notifications.userId, userId), isNull(notifications.seenAt))),
  ]);
  const items = rows.filter((row) => isKnownKind(row.kind)).map((row) => ({
    id: row.id,
    kind: row.kind as NotificationKind,
    payload: row.payload as unknown as NotificationPayload,
    seen: row.seenAt !== null,
    createdAt: row.createdAt.toISOString(),
  }));
  return { items, unread: unread?.value ?? 0 };
}

/**
 * Marca notificaciones propias como vistas.
 * @param userId Usuario autenticado; nunca toca filas de otros.
 * @param input Ids a marcar, o todas si se omiten.
 */
export async function markNotificationsSeen(userId: string, input: MarkSeenInput): Promise<void> {
  if (input.ids?.length === 0) return;
  await db
    .update(notifications)
    .set({ seenAt: new Date(), updatedAt: new Date() })
    .where(and(eq(notifications.userId, userId), isNull(notifications.seenAt), input.ids ? inArray(notifications.id, input.ids) : undefined));
}

/** Si el tipo guardado es uno que la UI sabe mostrar. */
function isKnownKind(kind: string): kind is NotificationKind {
  return (NOTIFICATION_KINDS as readonly string[]).includes(kind);
}
