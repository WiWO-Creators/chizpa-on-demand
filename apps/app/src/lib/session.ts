import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { AppError } from "@chizpa/shared";
import { auth, type Session } from "./auth";
import { firstTeamId } from "./teams";

/** Sesión de la petición actual, memorizada durante el render. */
export const getSession = cache(async (): Promise<Session | null> => auth.api.getSession({ headers: await headers() }));

/**
 * Email del usuario impersonado, si la sesión actual es una impersonación.
 * Solo consulta la sesión cuando existe la cookie que guarda la del staff.
 * @returns Email o null.
 */
export async function impersonatedEmail(): Promise<string | null> {
  const jar = await cookies();
  if (!jar.getAll().some((cookie) => cookie.name.endsWith("admin_session"))) return null;
  const session = await getSession();
  return session?.session.impersonatedBy ? session.user.email : null;
}

/**
 * Sesión obligatoria para páginas; redirige a /login si no hay.
 * @returns Sesión vigente.
 */
export async function requirePageSession(): Promise<Session> {
  const session = await getSession();
  if (!session) redirect("/login");
  return session;
}

/**
 * Sesión obligatoria para route handlers y server actions.
 * @returns Sesión vigente.
 * @throws AppError UNAUTHENTICATED si no hay sesión.
 */
export async function requireApiSession(): Promise<Session> {
  const session = await getSession();
  if (!session) throw new AppError("UNAUTHENTICATED", "Sesión requerida.");
  return session;
}

/**
 * Equipo activo de la sesión, con respaldo al primer equipo del usuario.
 * @param session Sesión vigente.
 * @returns ID del equipo.
 * @throws AppError NOT_FOUND si el usuario no pertenece a ningún equipo.
 */
export async function activeTeamId(session: Session): Promise<string> {
  const teamId = session.session.activeOrganizationId ?? (await firstTeamId(session.user.id));
  if (!teamId) throw new AppError("NOT_FOUND", "No perteneces a ningún equipo.");
  return teamId;
}
