/**
 * Streams SSE de un hilo. Un stream sigue abierto mientras el turno corre y,
 * después de `done`, mientras queden generaciones en curso en el hilo, para
 * que el cliente vea llegar las imágenes sin reconectar.
 */
import { schema } from "@chizpa/db";
import { type AgentEvent, formatSse } from "@chizpa/shared";
import { itemsAfter } from "@chizpa/threads";
import { and, count, eq } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { AgentDeps } from "./deps";
import { lockKey } from "./lock";

const PING_EVERY_MS = 15_000;
/** Tiempo máximo esperando generaciones después de `done`. */
export const SETTLE_TIMEOUT_MS = 10 * 60_000;

export interface StreamOptions {
  threadId: string;
  teamId: string;
  /** Si viene, reenvía primero los ítems posteriores (reconexión). */
  afterSeq?: number;
  /** Eventos a enviar antes de empezar (por ejemplo `thread.created`). */
  initial?: AgentEvent[];
  /** `true` si un turno arranca con este stream; si no, se cierra al asentarse. */
  turn: boolean;
  /** Arranca el turno ya suscrito, para no perder eventos. */
  start?: () => void;
}

/** Abre la respuesta SSE sobre la conexión cruda. */
function openSse(request: FastifyRequest, reply: FastifyReply) {
  reply.hijack();
  reply.raw.writeHead(200, {
    ...(reply.getHeaders() as Record<string, string>),
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  reply.raw.flushHeaders();
  let open = true;
  const ping = setInterval(() => reply.raw.write(": ping\n\n"), PING_EVERY_MS);
  const finish = () => {
    if (!open) return;
    open = false;
    clearInterval(ping);
    reply.raw.end();
  };
  request.raw.on("close", finish);
  return {
    get open() {
      return open;
    },
    send: (event: AgentEvent) => open && reply.raw.write(formatSse(event.event, event.data)),
    close: finish,
    onClose: (listener: () => void) => request.raw.on("close", listener),
  };
}

/** Generaciones del hilo que aún no terminan. */
async function pendingWidgets(deps: AgentDeps, threadId: string): Promise<number> {
  const { threadItems } = schema;
  const [row] = await deps.db
    .select({ n: count() })
    .from(threadItems)
    .where(and(eq(threadItems.threadId, threadId), eq(threadItems.type, "widget"), eq(threadItems.status, "in_progress")));
  return row?.n ?? 0;
}

/**
 * Indica si hay un turno vivo en el hilo. Exige además el lock para no
 * esperar por un hilo que quedó `running` tras una caída del proceso.
 */
async function isRunning(deps: AgentDeps, threadId: string): Promise<boolean> {
  const [row] = await deps.db.select({ status: schema.threads.status }).from(schema.threads).where(eq(schema.threads.id, threadId));
  return row?.status === "running" && (await deps.redis.exists(lockKey(threadId))) === 1;
}

/**
 * Sirve un stream SSE del hilo hasta que el turno termine y se asienten sus
 * generaciones, el cliente corte o venza el tiempo máximo.
 * @param deps Dependencias.
 * @param request Petición.
 * @param reply Respuesta (se toma el control de la conexión).
 * @param options Hilo, reenvío inicial y arranque del turno.
 */
export async function serveThreadStream(deps: AgentDeps, request: FastifyRequest, reply: FastifyReply, options: StreamOptions): Promise<void> {
  const sse = openSse(request, reply);
  let turnDone = !options.turn;
  const check = async () => {
    if (!sse.open || !turnDone) return;
    if (!(await isRunning(deps, options.threadId)) && (await pendingWidgets(deps, options.threadId)) === 0) sse.close();
  };
  const recheck = () => void check().catch((error) => deps.log.warn({ err: error }, "no se pudo revisar el hilo"));

  const unsubscribe = deps.hub.subscribe(options.threadId, options.teamId, (event) => {
    sse.send(event);
    if (event.event === "done") turnDone = true;
    if (event.event === "done" || (event.event === "thread.item.replaced" && event.data.item.status === "done")) recheck();
  });
  const timeout = setTimeout(sse.close, SETTLE_TIMEOUT_MS);
  sse.onClose(() => {
    unsubscribe();
    clearTimeout(timeout);
  });

  for (const event of options.initial ?? []) sse.send(event);
  if (options.afterSeq !== undefined) {
    for (const item of await itemsAfter(deps.db, options.threadId, options.afterSeq)) sse.send({ event: "thread.item.added", data: { item } });
  }
  options.start?.();
  recheck();
}
