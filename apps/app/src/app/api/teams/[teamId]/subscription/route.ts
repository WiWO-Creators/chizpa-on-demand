import { requireTeamRole } from "@/lib/access";
import { authed } from "@/lib/api";
import { subscriptionOverview } from "@/lib/billing/queries";

/** Plan, estado, renovación y facturas del equipo. */
export const GET = authed<{ teamId: string }>(async ({ params, session }) => {
  await requireTeamRole(session.user.id, params.teamId);
  return subscriptionOverview(params.teamId);
});
