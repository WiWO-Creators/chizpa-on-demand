import { brandFontsSchema } from "@chizpa/shared";
import { requireBrandAccess } from "@/lib/access";
import { authed, parseBody } from "@/lib/api";
import { saveFonts } from "@/lib/brand-dna";

type Params = { brandId: string };

/** Fija las fuentes de títulos y cuerpo (`null` las quita). */
export const PUT = authed<Params>(async ({ req, params, session }) => {
  await requireBrandAccess(session.user.id, params.brandId);
  const input = await parseBody(req, brandFontsSchema);
  return { dnaScore: await saveFonts(params.brandId, input) };
});
