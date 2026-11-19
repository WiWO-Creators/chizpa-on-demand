import { authed, parseWith } from "@/lib/api";
import { requireStaff, searchTeams, teamSearchSchema } from "@/lib/staff";

/** Busca equipos por nombre, slug o email de un miembro. */
export const GET = authed(async ({ req, session }) => {
  requireStaff(session);
  const { q } = parseWith(teamSearchSchema, { q: req.nextUrl.searchParams.get("q") ?? "" });
  return { teams: await searchTeams(q) };
});
