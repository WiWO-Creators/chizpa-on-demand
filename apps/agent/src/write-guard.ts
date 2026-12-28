/**
 * Candado de solo lectura del agente: un equipo con el plan cancelado, pausado
 * o impago más allá de la gracia no inicia turnos, tareas ni jobs que gasten
 * créditos o escriban. La regla vive en `@chizpa/credits` (la comparte la app).
 */
import { assertTeamWritable, teamAccessState } from "@chizpa/credits";
import type { Database } from "@chizpa/db";
import type { AgentTokenClaims } from "@chizpa/shared";

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * Mutaciones que siguen abiertas en solo lectura: detener o retomar un hilo,
 * exportar lo ya creado y el mantenimiento de hilos (renombrar o borrar no gasta).
 */
const OPEN_ROUTES: { method: string; pattern: RegExp }[] = [
  { method: "POST", pattern: /^\/brands\/[^/]+\/exports$/ },
  { method: "POST", pattern: /^\/threads\/[^/]+\/(stop|resume)$/ },
  { method: "PATCH", pattern: /^\/threads\/[^/]+$/ },
  { method: "DELETE", pattern: /^\/threads\/[^/]+$/ },
];

/**
 * Si la petición es una mutación que exige un equipo con acceso completo.
 * @param method Método HTTP.
 * @param url URL de la petición (con o sin query).
 * @returns false para lecturas y rutas que siguen abiertas.
 */
export function agentMutationNeedsWritableTeam(method: string, url: string): boolean {
  const verb = method.toUpperCase();
  if (!WRITE_METHODS.has(verb)) return false;
  const path = url.split("?")[0] ?? url;
  return !OPEN_ROUTES.some((route) => route.method === verb && route.pattern.test(path));
}

/**
 * Rechaza la petición si es una mutación y el equipo del token está en solo
 * lectura. El staff que impersona (`imp`) nunca queda bloqueado.
 * @param db Cliente.
 * @param claims Claims del token ya verificado.
 * @param method Método HTTP.
 * @param url URL de la petición.
 * @throws AppError SUBSCRIPTION_READ_ONLY.
 */
export async function guardReadOnlyRequest(db: Database, claims: AgentTokenClaims, method: string, url: string): Promise<void> {
  if (claims.imp || !agentMutationNeedsWritableTeam(method, url)) return;
  await assertTeamWritable(db, claims.teamId);
}

/**
 * Memoriza el acceso por equipo durante una pasada de jobs programados, para
 * no consultar la suscripción una vez por tarea o artículo.
 * @param db Cliente.
 * @returns Función que dice si un equipo puede escribir.
 */
export function writableTeamChecker(db: Database): (teamId: string) => Promise<boolean> {
  const cache = new Map<string, Promise<boolean>>();
  return (teamId) => {
    let known = cache.get(teamId);
    if (!known) {
      known = teamAccessState(db, teamId).then((access) => access.level === "full");
      cache.set(teamId, known);
    }
    return known;
  };
}
