/**
 * Contrato y utilidades de `POST /api/observability/client`: errores de
 * navegador (error boundaries, `window.onerror`, promesas rechazadas).
 *
 * Cuerpo JSON (máx. 16 KB), todos los campos acotados:
 *   { message, name?, stack?, componentStack?, digest?, url?, userAgent?, source? }
 * Respuestas: 204 guardado, 400 cuerpo inválido, 403 origen ajeno,
 * 413 cuerpo demasiado grande, 429 demasiadas peticiones.
 */
import { z } from "zod";

export const CLIENT_MAX_BODY_BYTES = 16 * 1024;
const WINDOW_MS = 60_000;
const MAX_TRACKED_KEYS = 5_000;

export const CLIENT_ERROR_SOURCES = ["error-boundary", "global-error", "window-error", "unhandled-rejection"] as const;

export const clientErrorSchema = z.strictObject({
  message: z.string().trim().min(1).max(1_000),
  name: z.string().trim().min(1).max(100).optional(),
  stack: z.string().max(8_000).optional(),
  /** Se acepta por compatibilidad con el cliente; se usa la cabecera `user-agent`. */
  userAgent: z.string().max(500).optional(),
  componentStack: z.string().max(3_000).optional(),
  /** Hash que Next adjunta a los errores de servidor mostrados en el cliente. */
  digest: z.string().max(100).optional(),
  url: z.string().max(500).optional(),
  source: z.enum(CLIENT_ERROR_SOURCES).default("error-boundary"),
});
export type ClientErrorInput = z.infer<typeof clientErrorSchema>;

/**
 * Error sintético con el nombre, mensaje y stack que reportó el navegador.
 * @param input Cuerpo validado.
 * @returns Error que `captureError` puede normalizar y agrupar.
 */
export function clientErrorFrom(input: ClientErrorInput): Error {
  const error = new Error(input.message);
  error.name = input.name ?? "ClientError";
  error.stack = input.stack ?? `${error.name}: ${input.message}`;
  return error;
}

/**
 * Contexto del error de navegador. La URL se reduce a su ruta (la query puede
 * traer tokens) y el user agent se acota.
 * @param input Cuerpo validado.
 * @param userAgent Cabecera `user-agent` de la petición.
 */
export function clientErrorContext(input: ClientErrorInput, userAgent: string | null): Record<string, unknown> {
  return {
    origin: "browser",
    source: input.source,
    path: pathOnly(input.url),
    digest: input.digest,
    componentStack: input.componentStack,
    userAgent: userAgent?.slice(0, 200),
  };
}

/**
 * Ruta de una URL, sin host ni query.
 * @param url URL absoluta o relativa.
 * @returns Ruta, o undefined si no se pudo interpretar.
 */
export function pathOnly(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    return new URL(url, "http://local").pathname;
  } catch {
    return undefined;
  }
}

/**
 * Indica si el `Origin` de una petición es aceptable: ausente (clientes que no
 * lo envían) o igual a alguno de los orígenes propios.
 * @param origin Cabecera `origin`.
 * @param allowed Orígenes propios (APP_URL y el de la propia petición).
 */
export function isAllowedOrigin(origin: string | null, allowed: string[]): boolean {
  return origin === null || allowed.includes(origin);
}

export interface RateLimiter {
  /** Cuenta un intento y devuelve false si la clave superó el máximo en la ventana. */
  allow(key: string, now?: number): boolean;
}

/**
 * Limitador de ventana fija en memoria por clave (IP). Es por instancia: en
 * serverless acota el abuso por contenedor, no es un límite global exacto.
 * @param perWindow Peticiones máximas por clave y ventana.
 * @param windowMs Tamaño de la ventana.
 */
export function createRateLimiter(perWindow: number, windowMs = WINDOW_MS): RateLimiter {
  const hits = new Map<string, { start: number; count: number }>();
  return {
    allow(key, now = Date.now()) {
      const entry = hits.get(key);
      if (!entry || now - entry.start >= windowMs) {
        if (hits.size >= MAX_TRACKED_KEYS) hits.clear();
        hits.set(key, { start: now, count: 1 });
        return true;
      }
      entry.count += 1;
      return entry.count <= perWindow;
    },
  };
}

/**
 * IP del cliente según el primer valor de `x-forwarded-for` (lo fija la plataforma).
 * @param forwardedFor Valor de la cabecera.
 * @returns IP o "unknown".
 */
export function clientIp(forwardedFor: string | null): string {
  return forwardedFor?.split(",")[0]?.trim().slice(0, 64) || "unknown";
}
