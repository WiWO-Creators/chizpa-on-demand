import { requireTeamRole } from "@/lib/access";
import { authed } from "@/lib/api";
import { canBilling } from "@/lib/billing/permissions";
import { subscriptionOverview } from "@/lib/billing/queries";

/** Plan, estado, renovación y facturas del equipo; las facturas solo las ven dueño y administradores. */
export const GET = authed<{ teamId: string }>(async ({ params, session }) => {
  const role = await requireTeamRole(session.user.id, params.teamId);
  const overview = await subscriptionOverview(params.teamId);
  if (canBilling(role, "view-invoices")) return overview;
  return { ...overview, invoices: [], nextCursor: undefined };
});
