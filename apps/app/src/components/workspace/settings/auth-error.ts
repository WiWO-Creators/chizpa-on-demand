const STATUS_CODES: Record<number, string> = {
  401: "UNAUTHENTICATED",
  403: "FORBIDDEN",
  404: "NOT_FOUND",
  409: "CONFLICT",
  422: "VALIDATION",
  429: "RATE_LIMITED",
};

/**
 * Convierte un error del cliente de Better Auth en un código de `AppError`.
 * @param error Error devuelto por `authClient`.
 * @returns Código estándar (QUOTA_EXCEEDED se conserva).
 */
export function authErrorCode(error: { code?: string; status?: number }): string {
  if (error.code === "QUOTA_EXCEEDED") return error.code;
  return STATUS_CODES[error.status ?? 500] ?? "INTERNAL";
}
