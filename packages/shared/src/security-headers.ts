/**
 * Cabeceras de seguridad HTTP de `apps/app` y `apps/site` (se importan desde
 * `next.config.ts` como `@chizpa/shared/security-headers`; no importar nada más
 * aquí: Node carga este archivo directamente al evaluar la config de Next).
 *
 * La CSP está en modo compatible: Next.js inyecta scripts en línea para hidratar
 * y Tailwind/React usan estilos en línea, así que `script-src` y `style-src`
 * llevan `'unsafe-inline'`. Endurecerla (nonce por petición en el proxy, sin
 * `'unsafe-inline'`) queda como mejora; mientras tanto el resto de directivas
 * limita orígenes, frames, objetos y `<base>`. Con `reportOnly` la política se
 * envía como `Content-Security-Policy-Report-Only` para observarla sin bloquear.
 */

export interface SecurityHeader {
  key: string;
  value: string;
}

export interface SecurityHeadersOptions {
  /** Quién puede embeber la página: `'none'` (X-Frame-Options DENY) o `'self'` (SAMEORIGIN). */
  frameAncestors: "'none'" | "'self'";
  /** Orígenes extra de `connect-src` (agente, almacenamiento S3/R2). */
  connectOrigins?: Array<string | undefined>;
  /** Orígenes extra de `frame-src` (por ejemplo YouTube en el sitio). */
  frameOrigins?: string[];
  /** Desarrollo local: permite `eval` y WebSocket para el recargado en caliente. */
  development?: boolean;
  /** Envía la CSP como solo reporte, sin bloquear nada. */
  reportOnly?: boolean;
}

const STRIPE_SCRIPT = "https://js.stripe.com";
const STRIPE_CONNECT = ["https://api.stripe.com", "https://m.stripe.network"];
const STRIPE_FRAMES = ["https://js.stripe.com", "https://hooks.stripe.com", "https://checkout.stripe.com"];
const HSTS_MAX_AGE_SECONDS = 63_072_000;

/**
 * Origen (`esquema://host[:puerto]`) de una URL, o `undefined` si falta o es inválida.
 * @param url URL completa, por ejemplo `AGENT_URL`.
 * @returns Origen sin ruta, o `undefined`.
 */
export function originOf(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const { origin } = new URL(url);
    return origin === "null" ? undefined : origin;
  } catch {
    return undefined;
  }
}

/**
 * Arma la política de seguridad de contenido.
 * @param options Orígenes permitidos y modo.
 * @returns Valor de la cabecera CSP (directivas separadas por `; `).
 */
export function buildCsp(options: SecurityHeadersOptions): string {
  const dev = options.development === true;
  const connectExtra = (options.connectOrigins ?? []).filter((origin): origin is string => Boolean(origin));
  const directives: Array<[string, string[]]> = [
    ["default-src", ["'self'"]],
    ["script-src", ["'self'", "'unsafe-inline'", STRIPE_SCRIPT, ...(dev ? ["'unsafe-eval'"] : [])]],
    ["style-src", ["'self'", "'unsafe-inline'"]],
    ["img-src", ["'self'", "data:", "blob:", "https:"]],
    ["media-src", ["'self'", "blob:", "https:"]],
    ["font-src", ["'self'", "data:"]],
    ["connect-src", ["'self'", ...STRIPE_CONNECT, ...connectExtra, ...(dev ? ["ws:", "http:"] : [])]],
    ["frame-src", [...STRIPE_FRAMES, ...(options.frameOrigins ?? [])]],
    ["frame-ancestors", [options.frameAncestors]],
    ["object-src", ["'none'"]],
    ["base-uri", ["'self'"]],
  ];
  const policy = directives.map(([name, sources]) => `${name} ${sources.join(" ")}`);
  if (!dev) policy.push("upgrade-insecure-requests");
  return policy.join("; ");
}

/**
 * Lista de cabeceras de seguridad para `headers()` de Next.js.
 * @param options Orígenes permitidos y modo.
 * @returns CSP, HSTS, X-Frame-Options, X-Content-Type-Options, Referrer-Policy y Permissions-Policy.
 */
export function securityHeaders(options: SecurityHeadersOptions): SecurityHeader[] {
  return [
    { key: options.reportOnly ? "Content-Security-Policy-Report-Only" : "Content-Security-Policy", value: buildCsp(options) },
    { key: "Strict-Transport-Security", value: `max-age=${HSTS_MAX_AGE_SECONDS}; includeSubDomains` },
    { key: "X-Frame-Options", value: options.frameAncestors === "'none'" ? "DENY" : "SAMEORIGIN" },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()" },
  ];
}
