import { brandLogoSchema } from "@chizpa/shared";
import { requireBrandAccess } from "@/lib/access";
import { authed, parseBody } from "@/lib/api";
import { removeLogo, setLogo } from "@/lib/brand-dna";

type Params = { brandId: string };

/** Usa como logo una imagen ya subida (propósito `logo`). */
export const PUT = authed<Params>(async ({ req, params, session }) => {
  await requireBrandAccess(session.user.id, params.brandId);
  const { uploadId } = await parseBody(req, brandLogoSchema);
  return setLogo(params.brandId, uploadId);
});

/** Quita el logo. */
export const DELETE = authed<Params>(async ({ params, session }) => {
  await requireBrandAccess(session.user.id, params.brandId);
  return { dnaScore: await removeLogo(params.brandId) };
});
