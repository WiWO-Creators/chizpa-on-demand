/** Códigos de error estables que viajan en `{ error: { code } }`. */
export const errorCodes = {
  VALIDATION: 422,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  CREDITS_INSUFFICIENT: 402,
  QUOTA_EXCEEDED: 403,
  /** El plan del equipo está en solo lectura (cancelado, pausado o con pago vencido). */
  SUBSCRIPTION_READ_ONLY: 402,
  RATE_LIMITED: 429,
  /** Falta conectar la cuenta donde se publicaría. */
  ACCOUNT_REQUIRED: 409,
  /** La fecha elegida ya pasó o está demasiado cerca. */
  SCHEDULE_IN_PAST: 422,
  PROVIDER_FAILED: 502,
  INTERNAL: 500,
} as const;

export type ErrorCode = keyof typeof errorCodes;

export type ErrorBody = {
  error: { code: ErrorCode; message: string; details?: unknown };
};

/** Error de dominio con código estable y status HTTP derivado. */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly details?: unknown;

  constructor(code: ErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.details = details;
  }

  get status(): number {
    return errorCodes[this.code];
  }
}

/**
 * Convierte cualquier error en el cuerpo y status que devuelve la API.
 * Los errores desconocidos se ocultan como INTERNAL para no filtrar detalles.
 *
 * @param error Error capturado.
 * @returns Status HTTP y cuerpo serializable.
 */
export function toErrorResponse(error: unknown): { status: number; body: ErrorBody } {
  if (error instanceof AppError) {
    const body: ErrorBody = { error: { code: error.code, message: error.message } };
    if (error.details !== undefined) body.error.details = error.details;
    return { status: error.status, body };
  }
  return {
    status: errorCodes.INTERNAL,
    body: { error: { code: "INTERNAL", message: "Error interno." } },
  };
}
