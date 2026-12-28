/** Validación del token corto que firma `apps/app` (`POST /api/agent/token`). */
import { schema, type Database } from "@chizpa/db";
import { AGENT_TOKEN_AUDIENCE, AppError, agentTokenClaimsSchema, type AgentTokenClaims } from "@chizpa/shared";
import { and, eq, isNull } from "drizzle-orm";
import { jwtVerify } from "jose";

const { brands, member, threads } = schema;

/**
 * Verifica firma, audiencia, vencimiento y forma del token.
 * @param header Cabecera `Authorization`.
 * @param secret `AGENT_JWT_SECRET`.
 * @throws AppError UNAUTHENTICATED si falta o no es válido.
 */
export async function verifyAgentToken(header: string | undefined, secret: string): Promise<AgentTokenClaims> {
  const token = header?.startsWith("Bearer ") ? header.slice(7) : undefined;
  if (!token) throw new AppError("UNAUTHENTICATED", "Falta el token del agente.");
  try {
    const { payload } = await jwtVerify(token, new TextEncoder().encode(secret), { audience: AGENT_TOKEN_AUDIENCE, algorithms: ["HS256"] });
    return agentTokenClaimsSchema.parse(payload);
  } catch {
    throw new AppError("UNAUTHENTICATED", "Token del agente inválido o vencido.");
  }
}

/**
 * Confirma que el usuario sigue en el equipo y que la marca es del equipo.
 * El token dura minutos, pero la membresía puede revocarse antes.
 * @param db Cliente.
 * @param claims Claims del token.
 * @returns Rol del usuario en el equipo.
 * @throws AppError FORBIDDEN si no corresponde.
 */
export async function assertBrandAccess(db: Database, claims: AgentTokenClaims): Promise<string> {
  const [row] = await db
    .select({ role: member.role })
    .from(brands)
    .innerJoin(member, and(eq(member.organizationId, brands.teamId), eq(member.userId, claims.sub)))
    .where(and(eq(brands.id, claims.brandId), eq(brands.teamId, claims.teamId), isNull(brands.deletedAt)));
  if (!row) throw new AppError("FORBIDDEN", "Sin acceso a esta marca.");
  return row.role;
}

/** Roles que administran integraciones, anuncios y facturación (igual que `MANAGER_ROLES` de la app). */
export const MANAGER_ROLES: readonly string[] = ["owner", "admin"];

/**
 * Exige un rol de administración.
 * @param role Rol del usuario en el equipo.
 * @throws AppError FORBIDDEN si es un miembro sin permisos de gestión.
 */
export function assertManager(role: string): void {
  if (!MANAGER_ROLES.includes(role)) throw new AppError("FORBIDDEN", "Solo dueños y admins pueden hacer esto.");
}

/**
 * Rechaza la acción si el token viene de una impersonación del staff: aprobar
 * acciones, lanzar anuncios y borrar hilos exigen al usuario real.
 * @param claims Claims del token.
 * @throws AppError FORBIDDEN durante una impersonación.
 */
export function assertNotImpersonating(claims: AgentTokenClaims): void {
  if (claims.imp) throw new AppError("FORBIDDEN", "No disponible mientras el staff impersona al usuario.");
}

/**
 * Carga un hilo de la marca del token.
 * @param db Cliente.
 * @param claims Claims.
 * @param threadId Hilo.
 * @throws AppError NOT_FOUND si no existe o es de otra marca.
 */
export async function loadThread(db: Database, claims: AgentTokenClaims, threadId: string) {
  const [thread] = await db
    .select()
    .from(threads)
    .where(and(eq(threads.id, threadId), eq(threads.brandId, claims.brandId), eq(threads.teamId, claims.teamId)));
  if (!thread) throw new AppError("NOT_FOUND", "Hilo inexistente.");
  return thread;
}
