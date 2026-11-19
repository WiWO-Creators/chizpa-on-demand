import { deleteArticle, getArticle, rescheduleArticle } from "@chizpa/publishing";
import { AppError, updateSeoArticleSchema } from "@chizpa/shared";
import { isUuid, requireBrandAccess } from "@/lib/access";
import { authed, parseBody } from "@/lib/api";
import { db } from "@/lib/db";
import { toArticleView } from "@/lib/seo";

type Params = { brandId: string; articleId: string };

/**
 * Marca autorizada y artículo con id válido.
 * @throws AppError NOT_FOUND si el id no es un UUID.
 */
async function authorize(userId: string, params: Params) {
  const { brand } = await requireBrandAccess(userId, params.brandId);
  if (!isUuid(params.articleId))
    throw new AppError("NOT_FOUND", "Artículo no encontrado.");
  return brand.id;
}

/** Detalle de un artículo. */
export const GET = authed<Params>(async ({ params, session }) => {
  const brandId = await authorize(session.user.id, params);
  return {
    article: await toArticleView(
      await getArticle(db, brandId, params.articleId),
    ),
  };
});

/** Cambia la fecha del artículo. */
export const PATCH = authed<Params>(async ({ req, params, session }) => {
  const brandId = await authorize(session.user.id, params);
  const { scheduledAt } = await parseBody(req, updateSeoArticleSchema);
  return {
    article: await toArticleView(
      await rescheduleArticle(db, brandId, params.articleId, scheduledAt),
    ),
  };
});

/** Quita el artículo del calendario (el blog sigue en la Library). */
export const DELETE = authed<Params>(async ({ params, session }) => {
  const brandId = await authorize(session.user.id, params);
  await deleteArticle(db, brandId, params.articleId);
  return { ok: true };
});
