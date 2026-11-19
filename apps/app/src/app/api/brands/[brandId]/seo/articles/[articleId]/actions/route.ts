import {
  approveArticle,
  cancelArticle,
  publishArticleNow,
} from "@chizpa/publishing";
import { AppError, seoArticleActionSchema } from "@chizpa/shared";
import { isUuid, requireBrandAccess } from "@/lib/access";
import { authed, parseBody } from "@/lib/api";
import { db } from "@/lib/db";
import { toArticleView } from "@/lib/seo";

type Params = { brandId: string; articleId: string };

const ACTIONS = {
  approve: approveArticle,
  cancel: cancelArticle,
  publish_now: publishArticleNow,
};

/** Aprueba y programa, cancela la programación o publica ahora. */
export const POST = authed<Params>(async ({ req, params, session }) => {
  const { brand } = await requireBrandAccess(session.user.id, params.brandId);
  if (!isUuid(params.articleId))
    throw new AppError("NOT_FOUND", "Artículo no encontrado.");
  const { action } = await parseBody(req, seoArticleActionSchema);
  const result = await ACTIONS[action](db, brand.id, params.articleId);
  return { article: await toArticleView(result) };
});
