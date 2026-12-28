/**
 * Qué no puede hacer el staff mientras impersona: cobros y acciones
 * destructivas sobre la cuenta. Puro para poder probarlo sin servidor.
 */

/** Rutas de Better Auth que borran o cambian credenciales y membresías. */
const BLOCKED_AUTH_PATHS = [
  "/api/auth/delete-user",
  "/api/auth/change-password",
  "/api/auth/change-email",
  "/api/auth/organization/delete",
  "/api/auth/organization/remove-member",
  "/api/auth/organization/leave",
  "/api/auth/link-social",
  "/api/auth/unlink-account",
  "/api/auth/update-user",
  "/api/auth/revoke-other-sessions",
];

/** La única baja permitida: terminar la propia impersonación. */
const STOP_IMPERSONATION_PATH = "/api/staff/impersonate";
const BILLING_ACTION = /^\/api\/teams\/[^/]+\/billing\//;

/**
 * Si la petición queda bloqueada durante una impersonación.
 * @param method Método HTTP.
 * @param pathname Ruta de la petición.
 * @returns true si debe rechazarse.
 */
export function blockedWhileImpersonating(method: string, pathname: string): boolean {
  if (method === "DELETE") return pathname !== STOP_IMPERSONATION_PATH;
  if (method !== "POST") return false;
  return BILLING_ACTION.test(pathname) || BLOCKED_AUTH_PATHS.includes(pathname);
}
