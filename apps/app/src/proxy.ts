import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";
import { REFERRAL_COOKIE, REFERRAL_COOKIE_DAYS, parseReferralCode } from "@/lib/referral-code";

/** Rutas accesibles sin sesión. */
const PUBLIC_PREFIXES = ["/login", "/signup", "/auth/", "/invite/", "/share/", "/ayuda", "/account-error", "/api/auth/", "/api/webhooks/", "/api/public/", "/api/health", "/api/observability/client"];

/**
 * Corte optimista: sin cookie de sesión redirige a /login conservando el destino.
 * La validación real de la sesión ocurre en cada página y route handler.
 * @param request Petición entrante.
 */
export function proxy(request: NextRequest) {
  return rememberReferral(request, guard(request));
}

/**
 * Deja pasar rutas públicas o con sesión; el resto va a /login (o 401 en la API).
 * @param request Petición entrante.
 */
function guard(request: NextRequest): NextResponse {
  const { pathname, search } = request.nextUrl;
  if (PUBLIC_PREFIXES.some((prefix) => pathname.startsWith(prefix))) return NextResponse.next();
  if (getSessionCookie(request)) return NextResponse.next();
  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: { code: "UNAUTHENTICATED", message: "Sesión requerida" } }, { status: 401 });
  }
  const url = new URL("/login", request.url);
  if (pathname !== "/") url.searchParams.set("next", `${pathname}${search}`);
  return NextResponse.redirect(url);
}

/**
 * Guarda `?ref=CODE` en una cookie para atribuir el registro al equipo que invitó.
 * @param request Petición entrante.
 * @param response Respuesta ya decidida.
 */
function rememberReferral(request: NextRequest, response: NextResponse): NextResponse {
  const code = parseReferralCode(request.nextUrl.searchParams.get("ref"));
  if (!code) return response;
  response.cookies.set(REFERRAL_COOKIE, code, {
    httpOnly: true,
    sameSite: "lax",
    secure: request.nextUrl.protocol === "https:",
    path: "/",
    maxAge: REFERRAL_COOKIE_DAYS * 86_400,
  });
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|svg|webp|ico|woff2?)$).*)"],
};
