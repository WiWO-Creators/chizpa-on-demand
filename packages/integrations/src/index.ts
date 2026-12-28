import { type AdLibraryProvider, createFakeAdLibrary, createMetaAdLibrary } from "./ad-library";
import { type AdsProvider, createFakeAdsProvider, createZernioAdsProvider } from "./ads";
import { createFakeSiteOAuthProvider, createSiteOAuthProvider, type SiteOAuthProvider } from "./site-oauth";
import { createFakeSocialProvider, createZernioProvider, type SocialProvider } from "./social";

export * from "./ad-library";
export * from "./ads";
export * from "./blog";
export * from "./crypto";
export * from "./lab-webhook";
export * from "./safe-url";
export * from "./site-oauth";
export * from "./social";

const ZERNIO_DEFAULT_URL = "https://zernio.com/api";
const ZERNIO_DEFAULT_TIMEOUT_MS = 15_000;

/**
 * Proveedor social según el entorno. Sin `SOCIAL_PROVIDER=zernio` se usa el
 * falso, así desarrollo y pruebas nunca publican en redes reales.
 * @param env Variables de entorno.
 * @throws Error si se pide Zernio sin `ZERNIO_API_KEY`.
 */
export function socialProviderFromEnv(env: Record<string, string | undefined> = process.env): SocialProvider {
  if (env.SOCIAL_PROVIDER !== "zernio") return createFakeSocialProvider();
  if (!env.ZERNIO_API_KEY) throw new Error("SOCIAL_PROVIDER=zernio requiere ZERNIO_API_KEY.");
  return createZernioProvider({
    apiKey: env.ZERNIO_API_KEY,
    baseUrl: env.ZERNIO_BASE_URL ?? ZERNIO_DEFAULT_URL,
    timeoutMs: Number(env.ZERNIO_TIMEOUT_MS ?? ZERNIO_DEFAULT_TIMEOUT_MS),
  });
}

/**
 * Proveedor de Meta Ads según el entorno. Sin `ADS_PROVIDER=zernio` se usa el
 * falso, así desarrollo y pruebas nunca crean campañas reales.
 * @param env Variables de entorno.
 * @throws Error si se pide Zernio sin `ZERNIO_API_KEY`.
 */
export function adsProviderFromEnv(env: Record<string, string | undefined> = process.env): AdsProvider {
  if (env.ADS_PROVIDER !== "zernio") return createFakeAdsProvider();
  if (!env.ZERNIO_API_KEY) throw new Error("ADS_PROVIDER=zernio requiere ZERNIO_API_KEY.");
  return createZernioAdsProvider({
    apiKey: env.ZERNIO_API_KEY,
    baseUrl: env.ZERNIO_BASE_URL ?? ZERNIO_DEFAULT_URL,
    timeoutMs: Number(env.ZERNIO_TIMEOUT_MS ?? ZERNIO_DEFAULT_TIMEOUT_MS),
  });
}

const META_GRAPH_DEFAULT_URL = "https://graph.facebook.com/v21.0";
const META_DEFAULT_TIMEOUT_MS = 15_000;
const AD_LIBRARY_DEFAULT_COUNTRIES = "CL,MX,AR,CO,PE,ES,US,BR";

/**
 * Biblioteca de anuncios según el entorno. Sin `AD_LIBRARY_PROVIDER=meta` se
 * usa la falsa, así desarrollo y pruebas no consultan a Meta.
 * @param env Variables de entorno.
 * @throws Error si se pide Meta sin `META_AD_LIBRARY_TOKEN`.
 */
export function adLibraryFromEnv(env: Record<string, string | undefined> = process.env): AdLibraryProvider {
  if (env.AD_LIBRARY_PROVIDER !== "meta") return createFakeAdLibrary();
  if (!env.META_AD_LIBRARY_TOKEN) throw new Error("AD_LIBRARY_PROVIDER=meta requiere META_AD_LIBRARY_TOKEN.");
  return createMetaAdLibrary({
    accessToken: env.META_AD_LIBRARY_TOKEN,
    baseUrl: env.META_GRAPH_URL ?? META_GRAPH_DEFAULT_URL,
    timeoutMs: Number(env.META_TIMEOUT_MS ?? META_DEFAULT_TIMEOUT_MS),
    countries: (env.AD_LIBRARY_COUNTRIES ?? AD_LIBRARY_DEFAULT_COUNTRIES).split(",").map((code) => code.trim().toUpperCase()),
  });
}

const SITE_OAUTH_DEFAULT_TIMEOUT_MS = 15_000;
const SHOPIFY_DEFAULT_SCOPES = "read_content,write_content,read_products";

/**
 * OAuth de WordPress.com y Shopify según el entorno. Sin
 * `SITE_OAUTH_PROVIDER=real` se usa el falso, que nunca sale de la app. Cada
 * plataforma queda disponible solo si tiene su client id y secret.
 * @param env Variables de entorno.
 */
export function siteOAuthFromEnv(env: Record<string, string | undefined> = process.env): SiteOAuthProvider {
  if (env.SITE_OAUTH_PROVIDER !== "real") return createFakeSiteOAuthProvider();
  const wordpress =
    env.WPCOM_CLIENT_ID && env.WPCOM_CLIENT_SECRET
      ? { clientId: env.WPCOM_CLIENT_ID, clientSecret: env.WPCOM_CLIENT_SECRET }
      : null;
  const shopify =
    env.SHOPIFY_CLIENT_ID && env.SHOPIFY_CLIENT_SECRET
      ? { clientId: env.SHOPIFY_CLIENT_ID, clientSecret: env.SHOPIFY_CLIENT_SECRET, scopes: env.SHOPIFY_SCOPES ?? SHOPIFY_DEFAULT_SCOPES }
      : null;
  return createSiteOAuthProvider({
    wordpress,
    shopify,
    timeoutMs: Number(env.SITE_OAUTH_TIMEOUT_MS ?? SITE_OAUTH_DEFAULT_TIMEOUT_MS),
  });
}
