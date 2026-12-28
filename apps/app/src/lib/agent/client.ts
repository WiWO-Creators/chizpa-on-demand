/**
 * Cliente del navegador para `apps/agent`: obtiene el token corto de la app,
 * lo reutiliza hasta poco antes de vencer y consume los streams SSE.
 */
import { AppError, type AgentEvent, type ErrorCode, createSseParser } from "@chizpa/shared";

/** Margen antes del vencimiento para renovar el token. */
const TOKEN_REFRESH_MARGIN_MS = 30_000;

interface CachedToken {
  brandId: string;
  token: string;
  agentUrl: string;
  expiresAt: number;
}

let cached: CachedToken | null = null;
let pending: Promise<CachedToken> | null = null;

/** Pide un token nuevo a la app. */
async function fetchToken(brandId: string): Promise<CachedToken> {
  const response = await fetch("/api/agent/token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ brandId }),
  });
  if (!response.ok) throw await toError(response);
  const data = (await response.json()) as { token: string; expiresAt: string; agentUrl: string };
  return { brandId, token: data.token, agentUrl: data.agentUrl.replace(/\/$/, ""), expiresAt: Date.parse(data.expiresAt) };
}

/**
 * Token vigente para la marca (comparte la petición si ya hay una en vuelo).
 * @param brandId Marca.
 */
async function agentToken(brandId: string): Promise<CachedToken> {
  if (cached && cached.brandId === brandId && cached.expiresAt - TOKEN_REFRESH_MARGIN_MS > Date.now()) return cached;
  pending ??= fetchToken(brandId).finally(() => {
    pending = null;
  });
  cached = await pending;
  return cached;
}

/** Convierte una respuesta de error de la API en `AppError`. */
async function toError(response: Response): Promise<AppError> {
  const body = (await response.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
  const code = (body?.error?.code ?? (response.status === 402 ? "CREDITS_INSUFFICIENT" : "INTERNAL")) as ErrorCode;
  return new AppError(code, body?.error?.message ?? response.statusText);
}

/**
 * Llamada JSON al agente.
 * @param brandId Marca del token.
 * @param path Ruta bajo la URL del agente (`/v1/...`).
 * @param init Opciones de `fetch`.
 * @throws AppError con el código que devolvió el agente.
 */
export async function agentFetch<T>(brandId: string, path: string, init: RequestInit = {}): Promise<T> {
  const { token, agentUrl } = await agentToken(brandId);
  const response = await fetch(`${agentUrl}${path}`, {
    ...init,
    headers: { ...(init.body ? { "Content-Type": "application/json" } : {}), Authorization: `Bearer ${token}`, ...init.headers },
  });
  if (!response.ok) throw await toError(response);
  return (response.status === 204 ? undefined : await response.json()) as T;
}

/**
 * POST que responde SSE; entrega cada evento hasta que el servidor cierra.
 * @param brandId Marca del token.
 * @param path Ruta del agente.
 * @param body Cuerpo JSON.
 * @param onEvent Receptor de eventos.
 * @param signal Corta la lectura (no detiene el turno en el servidor).
 * @throws AppError si la respuesta no es un stream.
 */
export async function agentStream(brandId: string, path: string, body: unknown, onEvent: (event: AgentEvent) => void, signal?: AbortSignal): Promise<void> {
  const { token, agentUrl } = await agentToken(brandId);
  const response = await fetch(`${agentUrl}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "text/event-stream", Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok || !response.body) throw await toError(response);
  const parse = createSseParser();
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    for (const event of parse(value)) onEvent(event);
  }
  for (const event of parse("\n\n")) onEvent(event);
}
