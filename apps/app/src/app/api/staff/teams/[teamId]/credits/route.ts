import { authed, parseBody } from "@/lib/api";
import { adjustTeamCredits, creditAdjustSchema, parseTeamId, requireStaff, staffTeamDetail } from "@/lib/staff";

/** Suma o descuenta créditos con motivo; devuelve la ficha actualizada. */
export const POST = authed<{ teamId: string }>(async ({ req, params, session }) => {
  requireStaff(session);
  const teamId = parseTeamId(params.teamId);
  await adjustTeamCredits(session.user.id, teamId, await parseBody(req, creditAdjustSchema));
  return staffTeamDetail(teamId);
});
