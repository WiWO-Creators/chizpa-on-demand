/**
 * Qué mutaciones de la API se bloquean cuando el equipo está en solo lectura.
 * Puro para poder probarlo sin servidor ni DB.
 */

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * Rutas que siguen abiertas con el plan en solo lectura: reactivar el cobro,
 * cuenta y sesión propias, invitaciones (viven en Better Auth), webhooks,
 * panel de staff, token del agente (el agente aplica su propio candado) y telemetría.
 */
const OPEN_PATHS = [
  /^\/api\/teams\/[^/]+\/billing\//,
  /^\/api\/me(\/|$)/,
  /^\/api\/auth\//,
  /^\/api\/webhooks\//,
  /^\/api\/staff\//,
  /^\/api\/agent\/token$/,
  /^\/api\/observability\//,
  /^\/api\/public\//,
];

/** Tipo de recurso de la ruta del que se deduce el equipo. */
export type WriteTarget = { kind: "team" | "brand" | "asset" | "upload"; id: string };

/**
 * Si la petición es una mutación que exige un equipo con acceso completo.
 * @param method Método HTTP.
 * @param pathname Ruta de la petición.
 * @returns false para lecturas y para las rutas que siguen abiertas.
 */
export function mutationNeedsWritableTeam(method: string, pathname: string): boolean {
  if (!WRITE_METHODS.has(method.toUpperCase())) return false;
  return !OPEN_PATHS.some((pattern) => pattern.test(pathname));
}

/**
 * Recurso de la URL que identifica al equipo, en orden de especificidad.
 * @param params Parámetros dinámicos de la ruta.
 * @returns El recurso o null si la ruta no depende de un equipo (la ruta decide por su cuenta).
 */
export function writeTargetOf(params: Record<string, unknown>): WriteTarget | null {
  const keys: [string, WriteTarget["kind"]][] = [
    ["teamId", "team"],
    ["brandId", "brand"],
    ["assetId", "asset"],
    ["uploadId", "upload"],
  ];
  for (const [key, kind] of keys) {
    const value = params[key];
    if (typeof value === "string" && value.length > 0) return { kind, id: value };
  }
  return null;
}
