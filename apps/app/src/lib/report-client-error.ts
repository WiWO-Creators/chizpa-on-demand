/** Endpoint del app que recibe los errores del navegador. */
const ENDPOINT = "/api/observability/client";
const MAX_MESSAGE = 1_000;
const MAX_STACK = 8_000;

export interface ReportableError extends Error {
  digest?: string;
}

/**
 * Envía un error del navegador al endpoint de observabilidad sin molestar al
 * usuario: `keepalive` para que sobreviva a una navegación y cualquier fallo
 * (red, endpoint caído, respuesta no 2xx) se ignora.
 * @param error Error capturado por un límite de error de Next.
 */
export function reportClientError(error: ReportableError): void {
  if (typeof window === "undefined") return;
  const body = JSON.stringify({
    message: error.message.slice(0, MAX_MESSAGE),
    stack: error.stack?.slice(0, MAX_STACK),
    digest: error.digest,
    url: window.location.href,
    userAgent: navigator.userAgent,
  });
  fetch(ENDPOINT, { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true }).catch(() => undefined);
}
