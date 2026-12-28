import { requireBrandAccess } from "@/lib/access";
import { authed, parseWith } from "@/lib/api";
import { assetListSchema, listAssets } from "@/lib/assets";

type Params = { brandId: string };

/** Assets de la marca paginados por cursor (`?type=&view=&status=&cursor=&limit=`). */
export const GET = authed<Params>(async ({ req, params, session }) => {
  await requireBrandAccess(session.user.id, params.brandId);
  const filter = parseWith(assetListSchema, Object.fromEntries(req.nextUrl.searchParams));
  return listAssets(params.brandId, filter);
});
