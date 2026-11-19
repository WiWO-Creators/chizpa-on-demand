import { selectShopifyBlogSchema } from "@chizpa/shared";
import { requireBrandAccess } from "@/lib/access";
import { authed, parseBody } from "@/lib/api";
import {
  chooseBrandShopifyBlog,
  listBrandShopifyBlogs,
} from "@/lib/site-oauth";

type Params = { brandId: string };

/** Blogs de la tienda Shopify conectada y el elegido. */
export const GET = authed<Params>(async ({ params, session }) => {
  const { brand } = await requireBrandAccess(session.user.id, params.brandId);
  return listBrandShopifyBlogs(brand.id);
});

/** Elige el blog de Shopify donde se publican los artículos. */
export const PUT = authed<Params>(async ({ req, params, session }) => {
  const { brand } = await requireBrandAccess(session.user.id, params.brandId);
  const { blogId } = await parseBody(req, selectShopifyBlogSchema);
  await chooseBrandShopifyBlog(brand.id, blogId);
  return { ok: true };
});
