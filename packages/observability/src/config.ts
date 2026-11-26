/** Configuración de observabilidad: todo viene del entorno, nada está fijo en el código. */
import type { ErrorApp } from "@chizpa/db/schema";

export interface ObservabilityConfig {
  /** Si es false, ni captura ni registra eventos (solo cae a logs). */
  enabled: boolean;
  /** Proceso que emite los errores. */
  app: ErrorApp;
  /** SHA del despliegue. */
  release: string | undefined;
  environment: string;
  /** Webhook al que se avisa de errores nuevos o reabiertos. Opcional. */
  alertWebhookUrl: string | undefined;
  alertTimeoutMs: number;
  /**
   * Si los errores de navegador (`app: "browser"`) también avisan por webhook.
   * Apagado por defecto: el endpoint que los recibe es público y un atacante
   * podría disparar alertas ilimitadas con mensajes distintos.
   */
  alertBrowserErrors: boolean;
  /** Tiempo máximo de espera de una escritura/lectura de observabilidad en la base. */
  dbTimeoutMs: number;
  /** Ventana mínima entre dos escrituras del mismo fingerprint en este proceso. */
  rateLimitMs: number;
  /** Enmascara claves `email` y valores con forma de correo. */
  redactEmail: boolean;
  /** Tamaño máximo (bytes de JSON) de las props de un evento de producto. */
  maxPropsBytes: number;
  /** Tamaño máximo (bytes de JSON) del contexto de un error. */
  maxContextBytes: number;
  /** Milisegundos de caché de un feature flag en memoria. */
  flagCacheMs: number;
  /** URL pública del panel de staff, para enlazarla en las alertas. */
  dashboardUrl: string | undefined;
}

type Env = Record<string, string | undefined>;

/**
 * Lee un entero positivo del entorno.
 * @param value Texto crudo.
 * @param fallback Valor si falta o es inválido.
 */
function positiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * Construye la configuración desde variables de entorno (todas opcionales).
 * `release` sale de `VERCEL_GIT_COMMIT_SHA`, `GIT_SHA` u `OBSERVABILITY_RELEASE`.
 * @param app Proceso que la usa.
 * @param env Entorno; por defecto `process.env`.
 * @returns Configuración con valores por defecto seguros.
 */
export function configFromEnv(app: ErrorApp, env: Env = process.env): ObservabilityConfig {
  const url = env.OBSERVABILITY_ALERT_WEBHOOK_URL?.trim();
  return {
    enabled: env.OBSERVABILITY_ENABLED !== "false",
    app,
    release: env.OBSERVABILITY_RELEASE || env.VERCEL_GIT_COMMIT_SHA || env.GIT_SHA || undefined,
    environment: env.OBSERVABILITY_ENVIRONMENT || env.VERCEL_ENV || env.NODE_ENV || "development",
    alertWebhookUrl: url ? url : undefined,
    alertTimeoutMs: positiveInt(env.OBSERVABILITY_ALERT_TIMEOUT_MS, 3_000),
    alertBrowserErrors: env.OBSERVABILITY_ALERT_BROWSER === "true",
    dbTimeoutMs: positiveInt(env.OBSERVABILITY_DB_TIMEOUT_MS, 3_000),
    rateLimitMs: positiveInt(env.OBSERVABILITY_RATE_LIMIT_MS, 10_000),
    redactEmail: env.OBSERVABILITY_REDACT_EMAIL !== "false",
    maxPropsBytes: positiveInt(env.OBSERVABILITY_MAX_PROPS_BYTES, 2_048),
    maxContextBytes: positiveInt(env.OBSERVABILITY_MAX_CONTEXT_BYTES, 8_192),
    flagCacheMs: positiveInt(env.OBSERVABILITY_FLAG_CACHE_MS, 30_000),
    dashboardUrl: env.OBSERVABILITY_DASHBOARD_URL?.trim() || undefined,
  };
}

/**
 * Días de retención de errores y eventos.
 * @param env Entorno; por defecto `process.env`.
 */
export function retentionDaysFromEnv(env: Env = process.env): number {
  return positiveInt(env.OBSERVABILITY_RETENTION_DAYS, 90);
}
