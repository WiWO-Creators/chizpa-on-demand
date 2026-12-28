/**
 * Instancia compartida del proceso y atajos `captureError` / `track` /
 * `isFeatureEnabled`. Vive en `globalThis` porque Next puede empaquetar este
 * módulo más de una vez (instrumentation, rutas, componentes de servidor).
 */
import type { CaptureContext, Observability } from "./instance";
import type { TrackContext } from "./events";
import type { FlagContext } from "./flags";

const KEY = Symbol.for("chizpa.observability");
type Holder = { [KEY]?: Observability };

/**
 * Registra la instancia del proceso.
 * @param instance Instancia creada con `createObservability`.
 */
export function setObservability(instance: Observability): void {
  (globalThis as Holder)[KEY] = instance;
}

/**
 * Instancia registrada, o undefined si el proceso aún no la configuró.
 */
export function getObservability(): Observability | undefined {
  return (globalThis as Holder)[KEY];
}

/**
 * Registra un error con la instancia del proceso. Sin instancia, solo lo
 * escribe en `console.error`. Nunca lanza.
 * @param err Error o valor lanzado.
 * @param context Contexto libre (se redacta antes de guardarse).
 */
export async function captureError(err: unknown, context: CaptureContext = {}): Promise<void> {
  const instance = getObservability();
  if (instance) return instance.captureError(err, context);
  console.error("[observability] sin instancia configurada", err);
}

/**
 * Registra un evento de producto con la instancia del proceso. Sin instancia
 * no hace nada. Nunca lanza.
 * @param name Nombre del evento (snake_case).
 * @param props Propiedades sin datos sensibles.
 * @param context Usuario, equipo y marca.
 */
export async function track(name: string, props?: Record<string, unknown>, context?: TrackContext): Promise<void> {
  await getObservability()?.track(name, props, context);
}

/**
 * Evalúa un feature flag con la instancia del proceso.
 * @param key Clave del flag.
 * @param context Usuario y equipo actuales.
 * @param fallback Valor si no hay instancia o la base falla.
 */
export async function isFeatureEnabled(key: string, context?: FlagContext, fallback = false): Promise<boolean> {
  const instance = getObservability();
  return instance ? instance.isFeatureEnabled(key, context, fallback) : fallback;
}
