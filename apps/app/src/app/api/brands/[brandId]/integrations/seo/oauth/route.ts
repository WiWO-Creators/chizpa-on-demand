import { siteOAuthStartSchema } from "@chizpa/shared";
import { MANAGER_ROLES, requireBrandAccess } from "@/lib/access";
import { authed, parseBody } from "@/lib/api";
import { siteAuthorizeUrl } from "@/lib/site-oauth";

type Params = { brandId: string };

/** Inicia el OAuth de WordPress.com o Shopify: devuelve la URL a la que ir. */
export const POST = authed<Params>(async ({ req, params, session }) => {
  const { brand } = await requireBrandAccess(session.user.id, params.brandId, MANAGER_ROLES);
  const input = await parseBody(req, siteOAuthStartSchema);
  return { url: siteAuthorizeUrl(brand.id, session.user.id, input) };
});
