import "server-only";
import { type TeamRole, requireTeamRole } from "../access";
import type { Session } from "../auth";
import { activeTeamId } from "../session";
import { canBilling } from "./permissions";

/**
 * Equipo sobre el que operan las páginas de cobro: el de `?team=` si el
 * usuario pertenece a él, si no el equipo activo de la sesión.
 * @param session Sesión.
 * @param teamParam Valor de `?team=`.
 * @returns Equipo, rol y si puede gestionar el cobro.
 * @throws AppError NOT_FOUND si el usuario no pertenece al equipo indicado.
 */
export async function billingTeam(session: Session, teamParam: string | string[] | undefined) {
  const teamId = typeof teamParam === "string" && teamParam ? teamParam : await activeTeamId(session);
  const role: TeamRole = await requireTeamRole(session.user.id, teamId);
  return { teamId, role, canManage: canBilling(role, "checkout") };
}
