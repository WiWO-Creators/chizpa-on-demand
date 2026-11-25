/**
 * Observabilidad propia del sitio. Usa la misma Postgres que la plataforma si
 * `DATABASE_URL` está definida; sin ella, los errores solo van a `console`.
 */
import { createDb } from "@chizpa/db";
import {
  configFromEnv,
  createObservability,
  getObservability,
  nextRequestContext,
  type Observability,
  setObservability,
} from "@chizpa/observability";
import type { Instrumentation } from "next";

/**
 * Instancia del proceso, o undefined si no hay base configurada.
 * @returns API de captura de errores y eventos del sitio.
 */
export function observability(): Observability | undefined {
  const existing = getObservability();
  if (existing) return existing;
  const url = process.env.DATABASE_URL;
  if (!url) return undefined;
  const instance = createObservability({ db: createDb(url, { max: 1 }), config: configFromEnv("site") });
  setObservability(instance);
  return instance;
}

/**
 * Guarda un error de petición de Next (`onRequestError`).
 * @param error Error lanzado.
 * @param request Ruta y método de la petición.
 * @param context Contexto de ruta de Next.
 */
export async function reportRequestError(
  error: unknown,
  request: Parameters<Instrumentation.onRequestError>[1],
  context: Parameters<Instrumentation.onRequestError>[2],
): Promise<void> {
  const instance = observability();
  if (instance) await instance.captureError(error, nextRequestContext(request, context));
  else console.error("[observability] DATABASE_URL no configurada; error solo en logs", error);
}
