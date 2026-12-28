import { AppError } from "@chizpa/shared";
import { requireTeamRole } from "@/lib/access";
import { authed } from "@/lib/api";
import { creditsOverview } from "@/lib/billing/queries";

/** Saldo, grants con vencimiento e historial (`?before=` para paginar). */
export const GET = authed<{ teamId: string }>(async ({ req, params, session }) => {
  await requireTeamRole(session.user.id, params.teamId);
  const raw = req.nextUrl.searchParams.get("before");
  const before = raw ? new Date(raw) : undefined;
  if (before && Number.isNaN(before.getTime())) throw new AppError("VALIDATION", "Cursor inválido.");
  return creditsOverview(params.teamId, before);
});
