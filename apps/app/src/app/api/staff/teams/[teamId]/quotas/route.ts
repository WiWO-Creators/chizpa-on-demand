import { authed, parseBody } from "@/lib/api";
import { parseTeamId, quotaOverrideSchema, requireStaff, setTeamQuotaOverrides, staffTeamDetail } from "@/lib/staff";

/** Cambia los límites de marcas y miembros; devuelve la ficha actualizada. */
export const PATCH = authed<{ teamId: string }>(async ({ req, params, session }) => {
  requireStaff(session);
  const teamId = parseTeamId(params.teamId);
  await setTeamQuotaOverrides(session.user.id, teamId, await parseBody(req, quotaOverrideSchema));
  return staffTeamDetail(teamId);
});
