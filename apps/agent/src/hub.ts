/**
 * Distribuye eventos a los streams SSE abiertos de cada hilo. Recibe los del
 * turno en curso (en proceso) y los del worker (Redis `progress:*` y
 * `credits:*`), para que varias pestañas y los reconectados vean lo mismo.
 */
import type { Database } from "@chizpa/db";
import { type ProgressMessage } from "@chizpa/jobs";
import type { AgentEvent } from "@chizpa/shared";
import { schema } from "@chizpa/db";
import { toThreadItem } from "@chizpa/threads";
import { eq } from "drizzle-orm";
import type { Redis } from "ioredis";

type Listener = (event: AgentEvent) => void;

export class EventHub {
  private readonly byThread = new Map<string, Set<Listener>>();
  private readonly teamOfThread = new Map<string, string>();

  /**
   * Suscribe un stream a un hilo.
   * @param threadId Hilo.
   * @param teamId Equipo (para los eventos de créditos).
   * @param listener Receptor.
   * @returns Función para desuscribir.
   */
  subscribe(threadId: string, teamId: string, listener: Listener): () => void {
    const set = this.byThread.get(threadId) ?? new Set();
    set.add(listener);
    this.byThread.set(threadId, set);
    this.teamOfThread.set(threadId, teamId);
    return () => {
      set.delete(listener);
      if (set.size === 0) {
        this.byThread.delete(threadId);
        this.teamOfThread.delete(threadId);
      }
    };
  }

  /**
   * Emite un evento a los streams del hilo.
   * @param threadId Hilo.
   * @param event Evento.
   */
  emit(threadId: string, event: AgentEvent): void {
    for (const listener of this.byThread.get(threadId) ?? []) listener(event);
  }

  /**
   * Emite a todos los hilos abiertos de un equipo.
   * @param teamId Equipo.
   * @param event Evento.
   */
  emitTeam(teamId: string, event: AgentEvent): void {
    for (const [threadId, team] of this.teamOfThread) if (team === teamId) this.emit(threadId, event);
  }

  /** Cantidad de streams abiertos (para métricas y pruebas). */
  get size(): number {
    let total = 0;
    for (const set of this.byThread.values()) total += set.size;
    return total;
  }
}

/**
 * Conecta el hub con los canales de Redis que publica el worker.
 * @param hub Hub.
 * @param subscriber Conexión dedicada a pub/sub.
 * @param db Cliente para recargar los ítems actualizados.
 */
export async function bridgeRedis(hub: EventHub, subscriber: Redis, db: Database): Promise<void> {
  await subscriber.psubscribe("progress:*", "credits:*");
  subscriber.on("pmessage", (_pattern: string, channel: string, raw: string) => {
    void relay(hub, db, channel, raw).catch(() => undefined);
  });
}

/** Traduce un mensaje de Redis en un evento del hub. */
async function relay(hub: EventHub, db: Database, channel: string, raw: string): Promise<void> {
  const [kind, id] = channel.split(":") as [string, string];
  if (kind === "credits") {
    hub.emitTeam(id, { event: "credits.updated", data: JSON.parse(raw) as { available: number; reserved: number } });
    return;
  }
  const message = JSON.parse(raw) as ProgressMessage;
  if (message.kind === "progress") {
    hub.emit(id, { event: "progress_update", data: { itemId: message.itemId, text: message.text, percent: message.percent } });
    return;
  }
  const [row] = await db.select().from(schema.threadItems).where(eq(schema.threadItems.id, message.itemId));
  if (row) hub.emit(id, { event: "thread.item.replaced", data: { item: toThreadItem(row) } });
}
