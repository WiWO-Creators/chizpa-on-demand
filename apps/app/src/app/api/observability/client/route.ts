import { NextResponse, type NextRequest } from "next/server";
import {
  CLIENT_MAX_BODY_BYTES,
  clientErrorContext,
  clientErrorFrom,
  clientErrorSchema,
  clientIp,
  createRateLimiter,
  isAllowedOrigin,
  readBodyLimited,
  type RateLimiter,
} from "@/lib/observability-client";
import { env } from "@/lib/env";
import { observability } from "@/lib/observability";

/** Multiplicador del tope por instancia para todas las IPs juntas. */
const GLOBAL_FACTOR = 30;

let limiters: { perIp: RateLimiter; global: RateLimiter } | undefined;

/**
 * Limitadores por IP (y global por instancia), creados en la primera petición
 * para no leer el entorno al cargar el módulo durante el build.
 */
function clientLimiters() {
  const perMinute = Number(env().OBSERVABILITY_CLIENT_RATE_PER_MINUTE);
  limiters ??= { perIp: createRateLimiter(perMinute), global: createRateLimiter(perMinute * GLOBAL_FACTOR) };
  return limiters;
}

/**
 * Recibe errores de navegador. Pública (sin sesión) para cubrir login y
 * páginas de error, pero acotada: origen propio, JSON estricto de hasta 16 KB
 * y límite por IP. Ver el contrato en `@/lib/observability-client`.
 * @param req Petición `POST` con el cuerpo JSON.
 * @returns 204 al guardar; 400, 403, 413 o 429 si se rechaza.
 */
export async function POST(req: NextRequest) {
  const allowedOrigins = [new URL(env().APP_URL).origin, req.nextUrl.origin];
  if (!isAllowedOrigin(req.headers.get("origin"), allowedOrigins)) return new NextResponse(null, { status: 403 });
  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > CLIENT_MAX_BODY_BYTES) return new NextResponse(null, { status: 413 });
  const { perIp, global } = clientLimiters();
  const ip = clientIp(req.headers, { trustedHeader: env().OBSERVABILITY_CLIENT_IP_HEADER, trustedHops: Number(env().OBSERVABILITY_CLIENT_TRUSTED_HOPS) });
  if (!perIp.allow(ip) || !global.allow("all")) {
    return new NextResponse(null, { status: 429, headers: { "retry-after": "60" } });
  }
  const raw = await readBodyLimited(req, CLIENT_MAX_BODY_BYTES);
  if (raw === null) return new NextResponse(null, { status: 413 });
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return new NextResponse(null, { status: 400 });
  }
  const parsed = clientErrorSchema.safeParse(json);
  if (!parsed.success) return new NextResponse(null, { status: 400 });
  await observability().captureError(clientErrorFrom(parsed.data), clientErrorContext(parsed.data, req.headers.get("user-agent")));
  return new NextResponse(null, { status: 204 });
}
