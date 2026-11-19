import { requireBrandAccess } from "@/lib/access";
import { authed } from "@/lib/api";
import { deleteCompetitor } from "@/lib/competitors";

type Params = { brandId: string; competitorId: string };

/** Deja de seguir a un competidor. */
export const DELETE = authed<Params>(async ({ params, session }) => {
  await requireBrandAccess(session.user.id, params.brandId);
  await deleteCompetitor(params.brandId, params.competitorId);
  return new Response(null, { status: 204 });
});
