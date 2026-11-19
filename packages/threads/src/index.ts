/**
 * Persistencia de hilos e ítems. El `seq` se asigna incrementando
 * `threads.last_seq` en la misma sentencia, así dos escritores (agente y
 * worker) nunca repiten número y el SSE puede reanudarse por `afterSeq`.
 */
import { and, asc, desc, eq, gt, sql } from "drizzle-orm";
import { type Database, schema } from "@chizpa/db";
import type { AssetSnapshot, ItemStatus, PayloadByType, ThreadItem, ThreadItemKind, ThreadSummary, WidgetPayload } from "@chizpa/shared";

const { threadItems, threads } = schema;
type ItemRow = typeof threadItems.$inferSelect;
type ThreadRow = typeof threads.$inferSelect;

export const ITEMS_PAGE_SIZE = 200;

/**
 * Convierte una fila en el ítem del contrato.
 * @param row Fila de `thread_items`.
 */
export function toThreadItem(row: ItemRow): ThreadItem {
  return {
    id: row.id,
    threadId: row.threadId,
    seq: row.seq,
    type: row.type as ThreadItemKind,
    status: row.status as ItemStatus,
    payload: row.payload,
    createdAt: row.createdAt.toISOString(),
  } as unknown as ThreadItem;
}

/**
 * Resumen público de un hilo.
 * @param row Fila de `threads`.
 */
export function toThreadSummary(row: ThreadRow): ThreadSummary {
  return { id: row.id, brandId: row.brandId, title: row.title, status: row.status, lastItemAt: row.lastItemAt?.toISOString() ?? null };
}

/**
 * Agrega un ítem al final del hilo.
 * @param db Cliente.
 * @param threadId Hilo.
 * @param type Tipo de ítem.
 * @param payload Contenido.
 * @param status `in_progress` mientras se completa.
 * @throws Error si el hilo no existe.
 */
export async function appendItem<K extends ThreadItemKind>(
  db: Database,
  threadId: string,
  type: K,
  payload: PayloadByType[K],
  status: ItemStatus = "done",
): Promise<ThreadItem> {
  return db.transaction(async (tx) => {
    const now = new Date();
    const [thread] = await tx
      .update(threads)
      .set({ lastSeq: sql`${threads.lastSeq} + 1`, lastItemAt: now })
      .where(eq(threads.id, threadId))
      .returning({ seq: threads.lastSeq });
    if (!thread) throw new Error(`Hilo inexistente: ${threadId}`);
    const [row] = await tx
      .insert(threadItems)
      .values({ threadId, seq: thread.seq, type, status, payload: payload as unknown as Record<string, unknown> })
      .returning();
    return toThreadItem(row!);
  });
}

/**
 * Reemplaza el payload y el estado de un ítem.
 * @param db Cliente.
 * @param itemId Ítem.
 * @param payload Nuevo contenido.
 * @param status Nuevo estado.
 */
export async function updateItem<K extends ThreadItemKind>(
  db: Database,
  itemId: string,
  payload: PayloadByType[K],
  status: ItemStatus = "done",
): Promise<ThreadItem | null> {
  const [row] = await db
    .update(threadItems)
    .set({ payload: payload as unknown as Record<string, unknown>, status })
    .where(eq(threadItems.id, itemId))
    .returning();
  return row ? toThreadItem(row) : null;
}

/**
 * Actualiza un asset dentro de un widget `asset.preview` bloqueando la fila,
 * para que varios jobs del mismo widget no se pisen.
 * @param db Cliente.
 * @param itemId Ítem del widget.
 * @param snapshot Estado nuevo del asset.
 * @returns El ítem actualizado, o `null` si no existe o no es un preview.
 */
export async function updateAssetInWidget(db: Database, itemId: string, snapshot: AssetSnapshot): Promise<ThreadItem | null> {
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(threadItems).where(eq(threadItems.id, itemId)).for("update");
    const payload = row?.payload as unknown as WidgetPayload | undefined;
    if (!row || payload?.widget.kind !== "asset.preview") return null;
    const assets = payload.widget.assets.map((asset) => (asset.id === snapshot.id ? { ...asset, ...snapshot } : asset));
    const settled = assets.every((asset) => asset.status === "ready" || asset.status === "failed");
    const [updated] = await tx
      .update(threadItems)
      .set({ payload: { widget: { kind: "asset.preview", assets } }, status: settled ? "done" : "in_progress" })
      .where(eq(threadItems.id, itemId))
      .returning();
    return toThreadItem(updated!);
  });
}

/**
 * Ítems de un hilo posteriores a `afterSeq`.
 * @param db Cliente.
 * @param threadId Hilo.
 * @param afterSeq Último `seq` conocido por el cliente.
 */
export async function itemsAfter(db: Database, threadId: string, afterSeq = 0): Promise<ThreadItem[]> {
  const rows = await db
    .select()
    .from(threadItems)
    .where(and(eq(threadItems.threadId, threadId), gt(threadItems.seq, afterSeq)))
    .orderBy(asc(threadItems.seq))
    .limit(ITEMS_PAGE_SIZE);
  return rows.map(toThreadItem);
}

/**
 * Últimos ítems del hilo en orden cronológico (contexto del modelo).
 * @param db Cliente.
 * @param threadId Hilo.
 * @param limit Cantidad máxima.
 */
export async function recentItems(db: Database, threadId: string, limit: number): Promise<ThreadItem[]> {
  const rows = await db.select().from(threadItems).where(eq(threadItems.threadId, threadId)).orderBy(desc(threadItems.seq)).limit(limit);
  return rows.reverse().map(toThreadItem);
}

/**
 * Cambia el estado del hilo.
 * @param db Cliente.
 * @param threadId Hilo.
 * @param status Estado.
 */
export async function setThreadStatus(db: Database, threadId: string, status: ThreadSummary["status"]): Promise<void> {
  await db.update(threads).set({ status }).where(eq(threads.id, threadId));
}
