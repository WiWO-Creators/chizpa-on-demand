export const ACCOUNT_ERROR_REASONS = ["unverified", "link_expired", "suspended", "no_access", "generic"] as const;
export type AccountErrorReason = (typeof ACCOUNT_ERROR_REASONS)[number];

/** Códigos (propios y de Better Auth) que apuntan a cada motivo, en minúsculas. */
const ALIASES: Record<string, AccountErrorReason> = {
  unverified: "unverified",
  email_not_verified: "unverified",
  link_expired: "link_expired",
  token_expired: "link_expired",
  invalid_token: "link_expired",
  suspended: "suspended",
  banned: "suspended",
  banned_user: "suspended",
  no_access: "no_access",
  forbidden: "no_access",
};

/**
 * Motivo a mostrar en `/account-error` a partir de `?reason=` o `?error=`.
 * @param raw Valor de la query (puede venir repetido o vacío).
 * @returns Un motivo conocido; `generic` si no se reconoce.
 */
export function accountErrorReason(raw: string | string[] | undefined): AccountErrorReason {
  const value = (Array.isArray(raw) ? raw[0] : raw)?.trim().toLowerCase();
  const found = value !== undefined && Object.hasOwn(ALIASES, value) ? ALIASES[value] : undefined;
  return found ?? "generic";
}

/**
 * Si el motivo se resuelve reenviando el enlace de verificación.
 * @param reason Motivo normalizado.
 */
export function canResendVerification(reason: AccountErrorReason): boolean {
  return reason === "unverified" || reason === "link_expired";
}
