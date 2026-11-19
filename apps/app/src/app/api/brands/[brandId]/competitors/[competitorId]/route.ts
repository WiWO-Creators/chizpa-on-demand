import { competitorUpdateSchema } from "@chizpa/shared";
import { requireBrandAccess } from "@/lib/access";
import { authed, parseBody } from "@/lib/api";
import { deleteCompetitor, updateCompetitor } from "@/lib/competitors";

type Params = { brandId: string; competitorId: string };

/** Edita un competidor. */
export const PATCH = authed<Params>(async ({ req, params, session }) => {
  await requireBrandAccess(session.user.id, params.brandId);
  const input = await parseBody(req, competitorUpdateSchema);
  return updateCompetitor(params.brandId, params.competitorId, input);
});

/** Deja de seguir a un competidor. */
export const DELETE = authed<Params>(async ({ params, session }) => {
  await requireBrandAccess(session.user.id, params.brandId);
  await deleteCompetitor(params.brandId, params.competitorId);
  return new Response(null, { status: 204 });
});
