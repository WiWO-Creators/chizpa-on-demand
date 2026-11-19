import { bulkAssetsSchema } from "@chizpa/shared";
import { requireBrandAccess } from "@/lib/access";
import { authed, parseBody } from "@/lib/api";
import { bulkUpdate } from "@/lib/library";

type Params = { brandId: string };

/** Acción masiva sobre assets de la marca: borrar, restaurar o favorito. */
export const POST = authed<Params>(async ({ req, params, session }) => {
  await requireBrandAccess(session.user.id, params.brandId);
  const { ids, action } = await parseBody(req, bulkAssetsSchema);
  return { affected: await bulkUpdate(params.brandId, ids, action) };
});
