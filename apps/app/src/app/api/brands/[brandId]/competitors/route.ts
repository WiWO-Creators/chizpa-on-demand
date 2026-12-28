import { requireBrandAccess } from "@/lib/access";
import { authed } from "@/lib/api";
import { listCompetitors } from "@/lib/competitors";

type Params = { brandId: string };

/** Competidores seguidos por la marca (se agregan desde la búsqueda del agente). */
export const GET = authed<Params>(async ({ params, session }) => {
  await requireBrandAccess(session.user.id, params.brandId);
  return { competitors: await listCompetitors(params.brandId) };
});
