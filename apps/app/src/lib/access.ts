import "server-only";
import { and, eq, isNull } from "drizzle-orm";
import { AppError } from "@chizpa/shared";
import { schema } from "@chizpa/db";
import { db } from "./db";

const { brands, member } = schema;

export type TeamRole = "owner" | "admin" | "member";
export type Brand = typeof brands.$inferSelect;

/** Roles que pueden administrar equipo, facturación e integraciones. */
export const MANAGER_ROLES: TeamRole[] = ["owner", "admin"];

/**
 * Rol del usuario en un equipo.
 * @param userId Usuario.
 * @param teamId Equipo.
 * @returns Rol o null si no es miembro.
 */
export async function teamRole(userId: string, teamId: string): Promise<TeamRole | null> {
  const [row] = await db
    .select({ role: member.role })
    .from(member)
    .where(and(eq(member.userId, userId), eq(member.organizationId, teamId)))
    .limit(1);
  return (row?.role as TeamRole | undefined) ?? null;
}

/**
 * Exige membresía (y opcionalmente un rol) en el equipo.
 * @param userId Usuario.
 * @param teamId Equipo.
 * @param roles Roles permitidos; vacío = cualquier miembro.
 * @returns Rol del usuario.
 * @throws AppError NOT_FOUND si no es miembro (no revela la existencia), FORBIDDEN si el rol no alcanza.
 */
export async function requireTeamRole(userId: string, teamId: string, roles: TeamRole[] = []): Promise<TeamRole> {
  const role = await teamRole(userId, teamId);
  if (!role) throw new AppError("NOT_FOUND", "Equipo no encontrado.");
  if (roles.length > 0 && !roles.includes(role)) throw new AppError("FORBIDDEN", "No tienes permisos para esta acción.");
  return role;
}

/**
 * Carga una marca validando que el usuario pertenezca a su equipo.
 * @param userId Usuario.
 * @param brandId Marca (UUID).
 * @param roles Roles permitidos; vacío = cualquier miembro.
 * @returns Marca y rol del usuario en el equipo.
 * @throws AppError NOT_FOUND si la marca no existe, está borrada o es de otro equipo.
 */
export async function requireBrandAccess(
  userId: string,
  brandId: string,
  roles: TeamRole[] = [],
): Promise<{ brand: Brand; role: TeamRole }> {
  if (!isUuid(brandId)) throw new AppError("NOT_FOUND", "Marca no encontrada.");
  const [row] = await db
    .select({ brand: brands, role: member.role })
    .from(brands)
    .innerJoin(member, and(eq(member.organizationId, brands.teamId), eq(member.userId, userId)))
    .where(and(eq(brands.id, brandId), isNull(brands.deletedAt)))
    .limit(1);
  if (!row) throw new AppError("NOT_FOUND", "Marca no encontrada.");
  const role = row.role as TeamRole;
  if (roles.length > 0 && !roles.includes(role)) throw new AppError("FORBIDDEN", "No tienes permisos para esta acción.");
  return { brand: row.brand, role };
}

/**
 * Valida el formato UUID antes de consultar (evita errores de cast en Postgres).
 * @param value Valor candidato.
 */
export function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}
