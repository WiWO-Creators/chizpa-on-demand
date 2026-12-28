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
    app: "browser",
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
 * Al llegar al tope de claves descarta primero las ventanas vencidas y luego las
 * más antiguas, así rotar IPs no reinicia los contadores de las demás.
 * @param perWindow Peticiones máximas por clave y ventana.
 * @param windowMs Tamaño de la ventana.
 * @param maxKeys Claves máximas en memoria.
 */
export function createRateLimiter(perWindow: number, windowMs = WINDOW_MS, maxKeys = MAX_TRACKED_KEYS): RateLimiter {
  // El orden de inserción es el orden de inicio de ventana: las más viejas (y
  // las primeras en vencer) están al frente.
  const hits = new Map<string, { start: number; count: number }>();

  /** Libera espacio: primero ventanas vencidas, luego la más antigua. Nunca vacía el mapa entero. */
  function makeRoom(now: number): void {
    for (const [key, entry] of hits) {
      if (now - entry.start < windowMs) break;
      hits.delete(key);
    }
    while (hits.size >= maxKeys) {
      const oldest = hits.keys().next().value;
      if (oldest === undefined) break;
      hits.delete(oldest);
    }
  }

  return {
    allow(key, now = Date.now()) {
      const entry = hits.get(key);
      if (!entry || now - entry.start >= windowMs) {
        hits.delete(key);
        makeRoom(now);
        hits.set(key, { start: now, count: 1 });
        return true;
      }
      entry.count += 1;
      return entry.count <= perWindow;
    },
  };
}

export interface ClientIpOptions {
  /** Cabecera de confianza que fija la plataforma (p. ej. `x-vercel-forwarded-for`). */
  trustedHeader?: string;
  /** Proxies de confianza delante de la app, para leer `x-forwarded-for` desde la derecha. */
  trustedHops?: number;
}

/** Cabeceras que la plataforma sobrescribe y el cliente no puede fijar. */
const PLATFORM_IP_HEADERS = ["x-vercel-forwarded-for", "x-real-ip"];

/**
 * IP del cliente sin confiar en lo que escribe el navegador. Orden: la cabecera
 * de confianza configurada, las que fija la plataforma (`x-vercel-forwarded-for`,
 * `x-real-ip`) y, si no hay ninguna, `x-forwarded-for` leído desde la derecha
 * (el último salto lo añade el proxy propio; el primero lo controla el cliente).
 * @param headers Cabeceras de la petición.
 * @param options Cabecera de confianza y número de saltos de confianza (1 por defecto).
 * @returns IP o "unknown".
 */
export function clientIp(headers: Pick<Headers, "get">, options: ClientIpOptions = {}): string {
  const names = [options.trustedHeader?.toLowerCase(), ...PLATFORM_IP_HEADERS].filter((name): name is string => Boolean(name));
  for (const name of names) {
    const value = headers.get(name)?.split(",")[0]?.trim();
    if (value) return value.slice(0, 64);
  }
  const hops = (headers.get("x-forwarded-for") ?? "").split(",").map((hop) => hop.trim()).filter(Boolean);
  const index = hops.length - Math.max(1, options.trustedHops ?? 1);
  return hops[Math.max(0, index)]?.slice(0, 64) || "unknown";
}

/**
 * Lee el cuerpo como texto con un tope de bytes, aunque no declare `content-length`
 * (chunked). Aborta la lectura en cuanto se supera el tope.
 * @param req Petición.
 * @param maxBytes Tamaño máximo permitido.
 * @returns El texto, o null si supera el tope.
 */
export async function readBodyLimited(req: Pick<Request, "body">, maxBytes: number): Promise<string | null> {
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}
