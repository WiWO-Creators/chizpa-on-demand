import { brandColorsSchema } from "@chizpa/shared";
import { requireBrandAccess } from "@/lib/access";
import { authed, parseBody } from "@/lib/api";
import { replaceColors } from "@/lib/brand-dna";

type Params = { brandId: string };

/** Reemplaza la paleta de la marca. */
export const PUT = authed<Params>(async ({ req, params, session }) => {
  await requireBrandAccess(session.user.id, params.brandId);
  const input = await parseBody(req, brandColorsSchema);
  return { dnaScore: await replaceColors(params.brandId, input) };
});
