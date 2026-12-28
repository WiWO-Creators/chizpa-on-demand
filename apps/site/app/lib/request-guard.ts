/**
 * Protecciones básicas para rutas públicas: límite de uso por IP y comprobación de origen.
 * El contador vive en memoria de cada instancia: frena ráfagas y abuso casual, no sustituye
 * a un límite compartido (WAF o Redis) si el tráfico crece.
 */

const WINDOW_BUCKETS = new Map<string, { count: number; resetAt: number }>();
const MAX_BUCKETS = 5000;

/**
 * IP del cliente según la cabecera del proxy.
 * @param request Petición entrante.
 * @returns Primera IP de `x-forwarded-for`, o "unknown".
 */
function clientIp(request: Request): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "unknown";
}

/**
 * Cuenta una petición contra el límite de su ventana.
 * @param request Petición entrante.
 * @param scope Nombre de la ruta (separa los contadores).
 * @param max Peticiones permitidas por ventana y por IP.
 * @param windowMs Duración de la ventana en milisegundos.
 * @returns `true` si la petición está dentro del límite.
 */
export function withinRateLimit(request: Request, scope: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  if (WINDOW_BUCKETS.size > MAX_BUCKETS) {
    for (const [key, bucket] of WINDOW_BUCKETS) if (bucket.resetAt <= now) WINDOW_BUCKETS.delete(key);
  }
  const key = `${scope}:${clientIp(request)}`;
  const bucket = WINDOW_BUCKETS.get(key);
  if (!bucket || bucket.resetAt <= now) {
    WINDOW_BUCKETS.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  bucket.count += 1;
  return bucket.count <= max;
}

/**
 * Rechaza peticiones de navegador que vienen de otro sitio.
 * @param request Petición entrante.
 * @returns `true` si no trae `Origin` (clientes no navegador) o si coincide con el host.
 */
export function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === (request.headers.get("host") ?? new URL(request.url).host);
  } catch {
    return false;
  }
}

/**
 * Respuesta 429 estándar de las rutas públicas.
 * @returns Respuesta JSON con `Retry-After`.
 */
export function tooManyRequests(): Response {
  return Response.json({ error: "Demasiadas solicitudes. Intenta de nuevo en un minuto." }, { status: 429, headers: { "Retry-After": "60" } });
}
