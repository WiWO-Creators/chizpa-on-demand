import "server-only";
import {
  credentialKeysFromEnv,
  decryptSecret,
  type KeyRing,
  type SiteGrant,
  type SiteOAuthProvider,
  type SitePlatform,
  siteOAuthFromEnv,
} from "@chizpa/integrations";
import {
  getSeoConnection,
  needsShopifyBlog,
  saveSeoConnection,
  sealSeoOAuthConnection,
  setShopifyBlog,
} from "@chizpa/publishing";
import { AppError, type SiteOAuthStart } from "@chizpa/shared";
import { db } from "./db";
import { env } from "./env";
import { signState, verifyState } from "./signed-state";

/** Vigencia del `state` del OAuth del blog. */
const SITE_STATE_TTL_MS = 15 * 60_000;
const SITE_STATE_PURPOSE = "site-connect";
const SITE_CALLBACK_PATH = "/api/integrations/site/callback";
const PLATFORMS: readonly string[] = ["wordpress", "shopify"];

interface SiteConnectState {
  brandId: string;
  userId: string;
  platform: SitePlatform;
  shopDomain: string | null;
}

/** Resultado del callback: a qué marca volver y si falta elegir el blog. */
export interface SiteConnectResult {
  brandId: string;
  platform: SitePlatform;
  needsBlog: boolean;
}

let cachedProvider: SiteOAuthProvider | undefined;

/** Proveedor de OAuth de sitios (falso salvo `SITE_OAUTH_PROVIDER=real`). */
export function siteOAuth(): SiteOAuthProvider {
  cachedProvider ??= siteOAuthFromEnv(env());
  return cachedProvider;
}

/** URL del callback registrada en las apps de WordPress.com y Shopify. */
const callbackUrl = () => new URL(SITE_CALLBACK_PATH, env().APP_URL).toString();

/**
 * Clave de cifrado de credenciales.
 * @throws AppError INTERNAL si falta.
 */
function encryptionKey(): KeyRing {
  const keys = credentialKeysFromEnv(process.env);
  if (!keys) throw new AppError("INTERNAL", "Falta CREDENTIALS_ENCRYPTION_KEY.");
  return keys;
}

/**
 * URL de autorización de WordPress.com o de la tienda Shopify.
 * @param brandId Marca a conectar.
 * @param userId Usuario que inicia (debe ser el mismo en el callback).
 * @param input Plataforma y, en Shopify, dominio de la tienda.
 */
export function siteAuthorizeUrl(
  brandId: string,
  userId: string,
  input: SiteOAuthStart,
): string {
  const shopDomain = input.platform === "shopify" ? input.shopDomain : null;
  const state = signState(
    SITE_STATE_PURPOSE,
    { brandId, userId, platform: input.platform, shopDomain },
    SITE_STATE_TTL_MS,
  );
  const redirectUrl = callbackUrl();
  return siteOAuth().authorizeUrl(
    input.platform === "shopify"
      ? {
          platform: "shopify",
          shopDomain: input.shopDomain,
          state,
          redirectUrl,
        }
      : { platform: "wordpress", state, redirectUrl },
  );
}

/**
 * Valida el `state` del callback.
 * @param value `state` de la query.
 * @throws AppError FORBIDDEN si es inválido, venció o la plataforma no aplica.
 */
export function verifySiteState(value: string | null): SiteConnectState {
  const state = verifyState(
    SITE_STATE_PURPOSE,
    value,
  ) as unknown as SiteConnectState;
  if (!PLATFORMS.includes(state.platform))
    throw new AppError("FORBIDDEN", "Conexión inválida.");
  return state;
}

/**
 * Canjea el `code` del callback por credenciales del sitio.
 * @param state Estado ya validado.
 * @param query Query completa (Shopify la firma con HMAC).
 * @throws AppError FORBIDDEN si la firma o la tienda no coinciden.
 */
async function exchangeGrant(
  state: SiteConnectState,
  query: URLSearchParams,
): Promise<SiteGrant> {
  const provider = siteOAuth();
  const code = query.get("code");
  if (!code || !provider.verifyCallback(state.platform, query))
    throw new AppError("FORBIDDEN", "Conexión inválida.");
  if (state.platform === "wordpress")
    return provider.exchange({
      platform: "wordpress",
      code,
      redirectUrl: callbackUrl(),
    });
  if (!state.shopDomain || query.get("shop") !== state.shopDomain)
    throw new AppError("FORBIDDEN", "La tienda no coincide.");
  return provider.exchange({
    platform: "shopify",
    shopDomain: state.shopDomain,
    code,
  });
}

/**
 * Completa el OAuth: guarda la conexión cifrada. En Shopify elige el blog
 * solo si la tienda tiene uno; si no, queda pendiente para la UI.
 * @param state Estado ya validado (marca y usuario comprobados por quien llama).
 * @param query Query del callback.
 */
export async function completeSiteOAuth(
  state: SiteConnectState,
  query: URLSearchParams,
): Promise<SiteConnectResult> {
  const grant = await exchangeGrant(state, query);
  let blogId: string | null = null;
  if (grant.platform === "shopify") {
    const blogs = await siteOAuth()
      .listShopifyBlogs(grant.shopDomain, grant.accessToken)
      .catch(() => []);
    blogId = blogs.length === 1 ? blogs[0]!.id : null;
  }
  const sealed = sealSeoOAuthConnection(grant, encryptionKey(), blogId);
  await saveSeoConnection(db, state.brandId, sealed);
  return {
    brandId: state.brandId,
    platform: state.platform,
    needsBlog: grant.platform === "shopify" && !blogId,
  };
}

/**
 * Tienda Shopify conectada de la marca con su token.
 * @throws AppError NOT_FOUND si la marca no tiene Shopify conectado.
 */
async function shopifyStore(brandId: string) {
  const row = await getSeoConnection(db, brandId);
  const shopDomain = row?.config.shopDomain;
  if (
    row?.provider !== "shopify" ||
    typeof shopDomain !== "string" ||
    !row.secretEnc
  )
    throw new AppError("NOT_FOUND", "La marca no tiene Shopify conectado.");
  return {
    row,
    shopDomain,
    accessToken: decryptSecret(row.secretEnc, encryptionKey()),
  };
}

/**
 * Blogs de la tienda conectada y el elegido.
 * @param brandId Marca.
 * @throws AppError NOT_FOUND sin Shopify; PROVIDER_FAILED si la tienda no responde.
 */
export async function listBrandShopifyBlogs(brandId: string) {
  const { row, shopDomain, accessToken } = await shopifyStore(brandId);
  const blogs = await siteOAuth()
    .listShopifyBlogs(shopDomain, accessToken)
    .catch(() => {
      throw new AppError(
        "PROVIDER_FAILED",
        "No pudimos leer los blogs de Shopify.",
      );
    });
  return {
    blogs,
    selectedId: needsShopifyBlog(row) ? null : String(row.config.blogId),
  };
}

/**
 * Elige el blog de Shopify donde publicar.
 * @param brandId Marca.
 * @param blogId Blog elegido; debe existir en la tienda.
 * @throws AppError VALIDATION si el blog no es de la tienda.
 */
export async function chooseBrandShopifyBlog(brandId: string, blogId: string) {
  const { blogs } = await listBrandShopifyBlogs(brandId);
  if (!blogs.some((blog) => blog.id === blogId))
    throw new AppError("VALIDATION", "El blog no pertenece a la tienda.");
  await setShopifyBlog(db, brandId, blogId);
}
