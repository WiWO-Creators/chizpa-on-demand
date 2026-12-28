/**
 * Instrumentación de Next: reporta a la observabilidad propia los errores de
 * render y route handlers del sitio (solo runtime Node: usa Postgres).
 */
import type { Instrumentation } from "next";

export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  try {
    const { reportRequestError } = await import("./app/lib/observability");
    await reportRequestError(error, request, context);
  } catch (internal) {
    console.error("[observability] no se pudo reportar el error de la petición", internal, error);
  }
};
