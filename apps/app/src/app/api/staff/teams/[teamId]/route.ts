import { authed } from "@/lib/api";
import { parseTeamId, requireStaff, staffTeamDetail } from "@/lib/staff";

/** Ficha del equipo para el panel de staff. */
export const GET = authed<{ teamId: string }>(async ({ params, session }) => {
  requireStaff(session);
  return staffTeamDetail(parseTeamId(params.teamId));
});
