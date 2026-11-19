import { brandDnaSchema } from "@chizpa/shared";
import { requireBrandAccess } from "@/lib/access";
import { authed, parseBody } from "@/lib/api";
import { brandDnaView, saveDna } from "@/lib/brand-dna";

type Params = { brandId: string };

/** Brand DNA completo: identidad, visual, voz, estrategia, pilares y score. */
export const GET = authed<Params>(async ({ params, session }) => {
  await requireBrandAccess(session.user.id, params.brandId);
  return brandDnaView(params.brandId);
});

/** Edita voz, audiencia y estrategia; devuelve el score recalculado. */
export const PUT = authed<Params>(async ({ req, params, session }) => {
  await requireBrandAccess(session.user.id, params.brandId);
  const input = await parseBody(req, brandDnaSchema);
  return { dnaScore: await saveDna(params.brandId, input) };
});
