import { requireTeamRole } from "@/lib/access";
import { authed, parseWith } from "@/lib/api";
import { rolesFor } from "@/lib/billing/permissions";
import { invoicesPage } from "@/lib/billing/queries";
import { invoicesQuerySchema } from "@/lib/billing/schemas";

/** Facturas del equipo paginadas (`?before=<issuedAt ISO>&limit=`); solo dueño y administradores. */
export const GET = authed<{ teamId: string }>(async ({ req, params, session }) => {
  await requireTeamRole(session.user.id, params.teamId, rolesFor("view-invoices"));
  const query = parseWith(invoicesQuerySchema, Object.fromEntries(req.nextUrl.searchParams));
  return invoicesPage(params.teamId, { before: query.before ? new Date(query.before) : undefined, limit: query.limit });
});
