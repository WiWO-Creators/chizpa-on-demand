import { deletePost, getPost, updatePost } from "@chizpa/publishing";
import { AppError, updateSocialPostSchema } from "@chizpa/shared";
import { isUuid, requireBrandAccess } from "@/lib/access";
import { authed, parseBody } from "@/lib/api";
import { db } from "@/lib/db";
import { toPostView } from "@/lib/social";

type Params = { brandId: string; postId: string };

/**
 * Marca autorizada y post con id válido.
 * @throws AppError NOT_FOUND si el id no es un UUID.
 */
async function authorize(userId: string, params: Params) {
  const { brand } = await requireBrandAccess(userId, params.brandId);
  if (!isUuid(params.postId))
    throw new AppError("NOT_FOUND", "Post no encontrado.");
  return brand.id;
}

/** Detalle de un post. */
export const GET = authed<Params>(async ({ params, session }) => {
  const brandId = await authorize(session.user.id, params);
  return { post: await toPostView(await getPost(db, brandId, params.postId)) };
});

/** Edita caption o fecha. */
export const PATCH = authed<Params>(async ({ req, params, session }) => {
  const brandId = await authorize(session.user.id, params);
  const input = await parseBody(req, updateSocialPostSchema);
  return {
    post: await toPostView(await updatePost(db, brandId, params.postId, input)),
  };
});

/** Borra un post que no se está publicando. */
export const DELETE = authed<Params>(async ({ params, session }) => {
  const brandId = await authorize(session.user.id, params);
  await deletePost(db, brandId, params.postId);
  return { ok: true };
});
