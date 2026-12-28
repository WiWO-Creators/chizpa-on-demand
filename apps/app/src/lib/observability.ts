import "server-only";
/**
 * Observabilidad propia de la app: instancia compartida del proceso y atajos
 * para registrar eventos de producto. Nunca lanzan: ver `@chizpa/observability`.
 */
import {
  configFromEnv,
  createObservability,
  getObservability,
  nextRequestContext,
  type Observability,
  setObservability,
  type TrackContext,
} from "@chizpa/observability";
import type { Instrumentation } from "next";
import { db } from "./db";

/**
 * Instancia del proceso; la crea la primera vez que se pide.
 * @returns API de captura de errores, eventos y flags de la app.
 */
export function observability(): Observability {
  const existing = getObservability();
  if (existing) return existing;
  const instance = createObservability({ db, config: configFromEnv("app") });
  setObservability(instance);
  return instance;
}

/**
 * Guarda un error de petición de Next (`onRequestError`).
 * @param error Error lanzado.
 * @param request Ruta y método de la petición.
 * @param context Contexto de ruta de Next.
 */
export async function reportRequestError(error: unknown, request: Parameters<Instrumentation.onRequestError>[1], context: Parameters<Instrumentation.onRequestError>[2]): Promise<void> {
  await observability().captureError(error, nextRequestContext(request, context));
}

/**
 * Registra un evento de producto sin bloquear al llamador ni propagar fallos.
 * @param name Nombre snake_case (ver `PRODUCT_EVENTS`).
 * @param context Usuario, equipo y marca asociados.
 * @param props Propiedades sin datos sensibles (se redactan igualmente).
 */
export function trackEvent(name: string, context: TrackContext = {}, props?: Record<string, unknown>): void {
  void observability().track(name, props, context);
}
