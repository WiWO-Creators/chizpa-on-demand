import { workspaceStatsQuerySchema } from "@chizpa/shared";
import { requireTeamRole } from "@/lib/access";
import { authed, parseWith } from "@/lib/api";
import { workspaceStats } from "@/lib/workspace-stats";

/** Racha, piezas por marca y heatmap anual de creaciones del equipo. */
export const GET = authed<{ teamId: string }>(
  async ({ req, params, session }) => {
    await requireTeamRole(session.user.id, params.teamId);
    const { year } = parseWith(workspaceStatsQuerySchema, {
      year: req.nextUrl.searchParams.get("year") ?? new Date().getUTCFullYear(),
    });
    return workspaceStats(params.teamId, session.user.id, year);
  },
);
