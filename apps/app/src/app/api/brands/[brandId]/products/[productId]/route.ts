import { productUpdateSchema } from "@chizpa/shared";
import { requireBrandAccess } from "@/lib/access";
import { authed, parseBody } from "@/lib/api";
import { deleteProduct, updateProduct } from "@/lib/products";

type Params = { brandId: string; productId: string };

/** Edita un producto. */
export const PATCH = authed<Params>(async ({ req, params, session }) => {
  await requireBrandAccess(session.user.id, params.brandId);
  const input = await parseBody(req, productUpdateSchema);
  return updateProduct(params.brandId, params.productId, input);
});

/** Borra un producto. */
export const DELETE = authed<Params>(async ({ params, session }) => {
  await requireBrandAccess(session.user.id, params.brandId);
  await deleteProduct(params.brandId, params.productId);
  return new Response(null, { status: 204 });
});
