/**
 * Cliente mínimo del agente para pruebas de carga: firma el token corto, abre
 * un turno por SSE y mide TTFB, `done` y cierre del stream.
 */
import { AGENT_TOKEN_AUDIENCE } from "@chizpa/shared";
import { SignJWT } from "jose";

const REQUEST_TIMEOUT_MS = 180_000;

export interface TurnResult {
  /** Código HTTP, o 0 si la conexión falló. */
  status: number;
  ttfbMs: number;
  /** Instante del evento `done` desde el inicio de la petición (-1 si no llegó). */
  doneMs: number;
  /** Instante en que el servidor cerró el stream. */
  closeMs: number;
  doneStatus: string | null;
  errorCode: string | null;
  threadId: string | null;
  failure: string | null;
}

/**
 * Firma el token de agente como lo hace `apps/app`.
 * @param secret `AGENT_JWT_SECRET` efímero de la ejecución.
 * @param claims Usuario, equipo y marca.
 */
export async function signAgentToken(secret: string, claims: { userId: string; teamId: string; brandId: string }): Promise<string> {
  return new SignJWT({ teamId: claims.teamId, brandId: claims.brandId })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(claims.userId)
    .setAudience(AGENT_TOKEN_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime("30m")
    .sign(new TextEncoder().encode(secret));
}

/** Extrae `{event, data}` de un bloque SSE. */
function parseBlock(block: string): { event: string; data: Record<string, unknown> } | null {
  const event = /^event: (.+)$/m.exec(block)?.[1];
  const data = /^data: (.+)$/m.exec(block)?.[1];
  if (!event || !data) return null;
  try {
    return { event, data: JSON.parse(data) as Record<string, unknown> };
  } catch {
    return null;
  }
}

/**
 * Envía un mensaje y consume el stream hasta que el servidor lo cierra.
 * @param baseUrl URL del agente.
 * @param token Token corto.
 * @param path Ruta `/v1/...` (hilo nuevo o mensaje en un hilo).
 * @param text Texto del usuario.
 */
export async function sendTurn(baseUrl: string, token: string, path: string, text: string): Promise<TurnResult> {
  const result: TurnResult = { status: 0, ttfbMs: -1, doneMs: -1, closeMs: -1, doneStatus: null, errorCode: null, threadId: null, failure: null };
  const t0 = performance.now();
  try {
    const response = await fetch(`${baseUrl}${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    result.status = response.status;
    result.ttfbMs = performance.now() - t0;
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      result.closeMs = performance.now() - t0;
      return result;
    }
    const decoder = new TextDecoder();
    let buffer = "";
    const reader = response.body.getReader();
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      buffer += decoder.decode(chunk.value, { stream: true });
      let cut = buffer.indexOf("\n\n");
      while (cut !== -1) {
        const parsed = parseBlock(buffer.slice(0, cut));
        buffer = buffer.slice(cut + 2);
        cut = buffer.indexOf("\n\n");
        if (!parsed) continue;
        if (parsed.event === "thread.created") result.threadId = ((parsed.data.thread as { id?: string } | undefined)?.id ?? null);
        if (parsed.event === "done" && result.doneMs < 0) {
          result.doneMs = performance.now() - t0;
          result.doneStatus = String(parsed.data.status ?? "");
        }
        if (parsed.event === "error") result.errorCode = String(parsed.data.code ?? "error");
      }
    }
    result.closeMs = performance.now() - t0;
  } catch (error) {
    result.failure = error instanceof Error ? error.name : String(error);
    result.closeMs = performance.now() - t0;
  }
  return result;
}

/**
 * Ejecuta `total` tareas con `concurrency` workers (modelo cerrado: cada
 * usuario virtual lanza la siguiente cuando termina la anterior).
 * @param concurrency Usuarios virtuales simultáneos.
 * @param total Tareas totales.
 * @param task Tarea que recibe su índice.
 */
export async function runPool<T>(concurrency: number, total: number, task: (index: number) => Promise<T>): Promise<T[]> {
  const results: T[] = new Array(total);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, total) }, async () => {
      for (let index = next++; index < total; index = next++) results[index] = await task(index);
    }),
  );
  return results;
}
