/** Instancia de observabilidad: captura de errores, eventos y flags sobre una base de datos. */
import { type Database, schema } from "@chizpa/db";
import type { ErrorApp } from "@chizpa/db/schema";
import { eq } from "drizzle-orm";
import { type AlertKind, sendAlert } from "./alerts";
import type { ObservabilityConfig } from "./config";
import { prepareEvent, type TrackContext } from "./events";
import { computeFingerprint, normalizeError } from "./fingerprint";
import { evaluateFlag, type FlagContext, type FlagDefinition } from "./flags";
import { jsonBytes, redact, scrubText } from "./redact";
import { createDbErrorStore, type ErrorStore } from "./store";

/** Contexto libre de un error. `app` reemplaza el proceso configurado (útil para errores de navegador). */
export type CaptureContext = Record<string, unknown> & { app?: ErrorApp };

export interface Logger {
  error(obj: Record<string, unknown>, message: string): void;
  warn?(obj: Record<string, unknown>, message: string): void;
}

export interface ObservabilityOptions {
  db: Database;
  config: ObservabilityConfig;
  /** pino en el agente y el worker; por defecto `console`. */
  logger?: Logger;
  /** Solo para pruebas. */
  store?: ErrorStore;
  fetch?: typeof fetch;
  now?: () => number;
}

export interface Observability {
  config: ObservabilityConfig;
  /** Registra un error. Nunca lanza ni rechaza. */
  captureError(err: unknown, context?: CaptureContext): Promise<void>;
  /** Registra un evento de producto. Nunca lanza ni rechaza. */
  track(name: string, props?: Record<string, unknown>, context?: TrackContext): Promise<void>;
  /** Evalúa un feature flag; ante un fallo de base devuelve `fallback`. */
  isFeatureEnabled(key: string, context?: FlagContext, fallback?: boolean): Promise<boolean>;
}

const MAX_TRACKED_FINGERPRINTS = 500;

/** Logger de reserva basado en `console`. */
const consoleLogger: Logger = {
  error: (obj, message) => console.error(message, obj),
  warn: (obj, message) => console.warn(message, obj),
};

/**
 * Limita la espera de una promesa para que una base lenta no cuelgue al llamador.
 * @param promise Operación a esperar.
 * @param ms Tiempo máximo en milisegundos.
 * @throws Error si vence el tiempo.
 */
async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`observabilidad: la base no respondió en ${ms} ms`)), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

interface RateEntry {
  lastWriteAt: number;
  skipped: number;
}

/**
 * Crea una instancia ligada a una base de datos y una configuración.
 * @param options Base, configuración y dependencias inyectables.
 * @returns API de captura, eventos y flags.
 */
export function createObservability(options: ObservabilityOptions): Observability {
  const { config, db } = options;
  const logger = options.logger ?? consoleLogger;
  const store = options.store ?? createDbErrorStore(db);
  const now = options.now ?? Date.now;
  const rate = new Map<string, RateEntry>();
  const flagCache = new Map<string, { flag: FlagDefinition | null; at: number }>();

  /**
   * Decide si escribir ahora (true) u omitir por rate-limit (false). Lo omitido
   * se suma al contador en la siguiente escritura.
   * @param key Fingerprint + app.
   * @returns Ocurrencias a registrar, o 0 si se omite.
   */
  function takeSlot(key: string): number {
    const at = now();
    const entry = rate.get(key);
    if (entry && at - entry.lastWriteAt < config.rateLimitMs) {
      entry.skipped += 1;
      return 0;
    }
    const occurrences = 1 + (entry?.skipped ?? 0);
    rate.delete(key);
    rate.set(key, { lastWriteAt: at, skipped: 0 });
    if (rate.size > MAX_TRACKED_FINGERPRINTS) rate.delete(rate.keys().next().value as string);
    return occurrences;
  }

  /** Devuelve las ocurrencias omitidas a la entrada, cuando la escritura falla. */
  function restoreSkipped(key: string, occurrences: number): void {
    const entry = rate.get(key);
    if (entry) entry.skipped += occurrences;
  }

  async function captureError(err: unknown, context: CaptureContext = {}): Promise<void> {
    const { app: appOverride, ...extra } = context;
    const app = appOverride ?? config.app;
    try {
      const normalized = normalizeError(err);
      const fingerprint = computeFingerprint(normalized);
      if (!config.enabled) {
        logger.error({ app, fingerprint, name: normalized.name, message: normalized.message }, "error capturado (observabilidad desactivada)");
        return;
      }
      const key = `${app}:${fingerprint}`;
      const occurrences = takeSlot(key);
      if (occurrences === 0) return;
      const message = scrubText(normalized.message, config.redactEmail);
      const stack = normalized.stack ? scrubText(normalized.stack, config.redactEmail) : undefined;
      let cleanContext = (redact(extra, { redactEmail: config.redactEmail, maxDepth: 4 }) as Record<string, unknown>) ?? {};
      if (jsonBytes(cleanContext) > config.maxContextBytes) cleanContext = { _truncated: true };
      let result;
      try {
        result = await withTimeout(
          store.upsertError({
            fingerprint,
            app,
            release: config.release,
            environment: config.environment,
            name: normalized.name,
            message,
            stack,
            context: cleanContext,
            occurrences,
          }),
          config.dbTimeoutMs,
        );
      } catch (dbError) {
        restoreSkipped(key, occurrences);
        logger.error({ app, fingerprint, name: normalized.name, message, dbError: String(dbError) }, "no se pudo guardar el error; queda solo en logs");
        return;
      }
      const alertable = app !== "browser" || config.alertBrowserErrors;
      if (alertable && (result.isNew || result.reopened)) {
        const kind: AlertKind = result.isNew ? "new" : "reopened";
        await sendAlert(
          { kind, app, fingerprint, name: normalized.name, message, release: config.release, environment: config.environment, count: result.count, url: config.dashboardUrl },
          { webhookUrl: config.alertWebhookUrl, timeoutMs: config.alertTimeoutMs, fetch: options.fetch },
        );
      }
    } catch (internal) {
      logger.error({ internal: String(internal) }, "falló la captura de un error");
    }
  }

  async function track(name: string, props?: Record<string, unknown>, context: TrackContext = {}): Promise<void> {
    try {
      const event = prepareEvent(name, props, context, config.maxPropsBytes);
      if (!event) {
        logger.warn?.({ name }, "evento de producto con nombre inválido; descartado");
        return;
      }
      if (!config.enabled) return;
      await withTimeout(Promise.resolve(db.insert(schema.productEvents).values(event)), config.dbTimeoutMs);
    } catch (error) {
      logger.warn?.({ name, error: String(error) }, "no se pudo registrar el evento de producto");
    }
  }

  async function isFeatureEnabled(key: string, context: FlagContext = {}, fallback = false): Promise<boolean> {
    try {
      const at = now();
      let cached = flagCache.get(key);
      if (!cached || at - cached.at >= config.flagCacheMs) {
        const [row] = await withTimeout(db.select().from(schema.featureFlags).where(eq(schema.featureFlags.key, key)).limit(1), config.dbTimeoutMs);
        cached = { flag: row ? { enabled: row.enabled, rolloutPercent: row.rolloutPercent, teamsAllowlist: row.teamsAllowlist } : null, at };
        flagCache.set(key, cached);
      }
      return evaluateFlag(key, cached.flag, context);
    } catch (error) {
      logger.warn?.({ key, error: String(error) }, "no se pudo leer el feature flag; se usa el valor por defecto");
      return fallback;
    }
  }

  return { config, captureError, track, isFeatureEnabled };
}
