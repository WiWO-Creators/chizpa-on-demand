import { requireBrandAccess } from "@/lib/access";
import { authed } from "@/lib/api";
import { listCompetitorAdViews } from "@/lib/competitors";

type Params = { brandId: string };

/** Anuncios activos de los competidores; `?competitorId=` filtra por uno. */
export const GET = authed<Params>(async ({ req, params, session }) => {
  await requireBrandAccess(session.user.id, params.brandId);
  const competitorId = new URL(req.url).searchParams.get("competitorId");
  return {
    ads: await listCompetitorAdViews(params.brandId, competitorId || null),
  };
});
