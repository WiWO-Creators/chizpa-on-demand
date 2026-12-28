import { refreshDnaScore } from "@chizpa/brand";
import { updateBrandSchema } from "@chizpa/shared";
import { MANAGER_ROLES, requireBrandAccess } from "@/lib/access";
import { authed, parseBody } from "@/lib/api";
import { archiveBrand, updateBrand } from "@/lib/brands";
import { db } from "@/lib/db";

type Params = { brandId: string };

/** Detalle de una marca del equipo del usuario. */
export const GET = authed<Params>(async ({ params, session }) => {
  const { brand } = await requireBrandAccess(session.user.id, params.brandId);
  return brand;
});

/** Edita nombre, web, idioma, zona o identidad básica. */
export const PATCH = authed<Params>(async ({ req, params, session }) => {
  await requireBrandAccess(session.user.id, params.brandId);
  const input = await parseBody(req, updateBrandSchema);
  const brand = await updateBrand(params.brandId, input);
  return { ...brand, dnaScore: await refreshDnaScore(db, params.brandId) };
});

/** Archiva la marca (solo owner o admin). */
export const DELETE = authed<Params>(async ({ params, session }) => {
  await requireBrandAccess(session.user.id, params.brandId, MANAGER_ROLES);
  await archiveBrand(params.brandId);
  return new Response(null, { status: 204 });
});
