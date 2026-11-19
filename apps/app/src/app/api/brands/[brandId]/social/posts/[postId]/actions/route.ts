import { approvePost, cancelPost } from "@chizpa/publishing";
import { AppError, socialPostActionSchema } from "@chizpa/shared";
import { isUuid, requireBrandAccess } from "@/lib/access";
import { authed, parseBody } from "@/lib/api";
import { db } from "@/lib/db";
import { toPostView } from "@/lib/social";

type Params = { brandId: string; postId: string };

/** Aprueba y programa (`approve`) o cancela la programación (`cancel`). */
export const POST = authed<Params>(async ({ req, params, session }) => {
  const { brand } = await requireBrandAccess(session.user.id, params.brandId);
  if (!isUuid(params.postId))
    throw new AppError("NOT_FOUND", "Post no encontrado.");
  const { action } = await parseBody(req, socialPostActionSchema);
  const result =
    action === "approve"
      ? await approvePost(db, brand.id, params.postId)
      : await cancelPost(db, brand.id, params.postId);
  return { post: await toPostView(result) };
});
