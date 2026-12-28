import { pillarsSchema } from "@chizpa/shared";
import { requireBrandAccess } from "@/lib/access";
import { authed, parseBody } from "@/lib/api";
import { savePillars } from "@/lib/brand-dna";

type Params = { brandId: string };

/** Reemplaza los canales donde la marca quiere crecer. */
export const PUT = authed<Params>(async ({ req, params, session }) => {
  await requireBrandAccess(session.user.id, params.brandId);
  const { pillars } = await parseBody(req, pillarsSchema);
  await savePillars(params.brandId, pillars);
  return { pillars };
});
