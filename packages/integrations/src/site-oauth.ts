/**
 * OAuth para conectar el blog de la marca: WordPress.com (el usuario elige un
 * sitio y el token sirve solo para ese sitio) y Shopify (app propia de
 * Chizpa instalada en la tienda). En desarrollo y pruebas, un proveedor falso
 * vuelve al callback sin salir de la app.
 */
import { listShopifyBlogs, type BlogClientOptions } from "./blog";
import { verifyHmac } from "./crypto";

export type SitePlatform = "wordpress" | "shopify";

/** Pedido de autorización: Shopify necesita el dominio de la tienda. */
export type SiteAuthorizeRequest =
  | { platform: "wordpress"; state: string; redirectUrl: string }
  | { platform: "shopify"; shopDomain: string; state: string; redirectUrl: string };

/** Canje del `code` que vuelve en el callback. */
export type SiteExchangeRequest =
  | { platform: "wordpress"; code: string; redirectUrl: string }
  | { platform: "shopify"; shopDomain: string; code: string };

/** Credenciales obtenidas: WordPress.com informa el sitio elegido. */
export type SiteGrant =
  | { platform: "wordpress"; accessToken: string; siteId: string; siteUrl: string }
  | { platform: "shopify"; shopDomain: string; accessToken: string };

export interface SiteOAuthProvider {
  readonly name: "real" | "fake";
  /** URL a la que se envía al usuario para autorizar. */
  authorizeUrl(request: SiteAuthorizeRequest): string;
  /** Verifica la firma del callback (Shopify firma la query con HMAC). */
  verifyCallback(platform: SitePlatform, query: URLSearchParams): boolean;
  /** Canjea el `code` por un token. */
  exchange(request: SiteExchangeRequest): Promise<SiteGrant>;
  /** Blogs de la tienda para elegir destino. */
  listShopifyBlogs(shopDomain: string, accessToken: string): Promise<{ id: string; title: string }[]>;
}

/** Error del OAuth de sitios (configuración ausente o canje rechazado). */
export class SiteOAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SiteOAuthError";
  }
}

export interface SiteOAuthOptions {
  wordpress: { clientId: string; clientSecret: string } | null;
  shopify: { clientId: string; clientSecret: string; scopes: string } | null;
  timeoutMs: number;
  fetch?: typeof fetch;
}

const WPCOM_AUTHORIZE_URL = "https://public-api.wordpress.com/oauth2/authorize";
const WPCOM_TOKEN_URL = "https://public-api.wordpress.com/oauth2/token";

/**
 * Credenciales de la app de un proveedor, o error si no está configurada.
 * @param value Credenciales.
 * @param platform Proveedor, para el mensaje.
 * @throws SiteOAuthError si faltan.
 */
function required<T>(value: T | null, platform: SitePlatform): T {
  if (!value) throw new SiteOAuthError(`El OAuth de ${platform} no está configurado.`);
  return value;
}

/**
 * Mensaje firmado por Shopify: la query sin `hmac`, ordenada por clave.
 * @param query Parámetros del callback.
 */
export function shopifySignedMessage(query: URLSearchParams): string {
  return [...query.entries()]
    .filter(([key]) => key !== "hmac" && key !== "signature")
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join("&");
}

/**
 * Proveedor real contra WordPress.com y Shopify.
 * @param options Credenciales de cada app y cliente HTTP.
 */
export function createSiteOAuthProvider(options: SiteOAuthOptions): SiteOAuthProvider {
  const doFetch = options.fetch ?? fetch;

  /**
   * POST que devuelve JSON o lanza con el status.
   * @throws SiteOAuthError si el proveedor rechaza el canje.
   */
  async function postJson(url: string, init: RequestInit): Promise<Record<string, unknown>> {
    const response = await doFetch(url, { ...init, method: "POST", signal: AbortSignal.timeout(options.timeoutMs) });
    const data = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok || !data) throw new SiteOAuthError(`El proveedor rechazó la conexión (${response.status}).`);
    return data;
  }

  const blogOptions: BlogClientOptions = { timeoutMs: options.timeoutMs, fetch: options.fetch };

  return {
    name: "real",
    authorizeUrl(request) {
      if (request.platform === "wordpress") {
        const app = required(options.wordpress, "wordpress");
        const query = new URLSearchParams({ client_id: app.clientId, redirect_uri: request.redirectUrl, response_type: "code", state: request.state });
        return `${WPCOM_AUTHORIZE_URL}?${query}`;
      }
      const app = required(options.shopify, "shopify");
      const query = new URLSearchParams({ client_id: app.clientId, scope: app.scopes, redirect_uri: request.redirectUrl, state: request.state });
      return `https://${request.shopDomain}/admin/oauth/authorize?${query}`;
    },
    verifyCallback(platform, query) {
      if (platform === "wordpress") return true;
      const app = required(options.shopify, "shopify");
      const hmac = query.get("hmac");
      return Boolean(hmac) && verifyHmac(shopifySignedMessage(query), hmac!, app.clientSecret);
    },
    async exchange(request) {
      if (request.platform === "wordpress") {
        const app = required(options.wordpress, "wordpress");
        const body = new URLSearchParams({
          client_id: app.clientId,
          client_secret: app.clientSecret,
          redirect_uri: request.redirectUrl,
          code: request.code,
          grant_type: "authorization_code",
        });
        const data = await postJson(WPCOM_TOKEN_URL, { body });
        if (typeof data.access_token !== "string" || data.blog_id === undefined) throw new SiteOAuthError("WordPress.com no devolvió el sitio.");
        return { platform: "wordpress", accessToken: data.access_token, siteId: String(data.blog_id), siteUrl: String(data.blog_url ?? "") };
      }
      const app = required(options.shopify, "shopify");
      const data = await postJson(`https://${request.shopDomain}/admin/oauth/access_token`, {
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ client_id: app.clientId, client_secret: app.clientSecret, code: request.code }),
      });
      if (typeof data.access_token !== "string") throw new SiteOAuthError("Shopify no devolvió el token.");
      return { platform: "shopify", shopDomain: request.shopDomain, accessToken: data.access_token };
    },
    listShopifyBlogs(shopDomain, accessToken) {
      return listShopifyBlogs({ shopDomain, accessToken }, blogOptions);
    },
  };
}

/** Blogs de demo de la tienda falsa. */
const FAKE_SHOPIFY_BLOGS = [
  { id: "gid://shopify/Blog/1001", title: "Noticias" },
  { id: "gid://shopify/Blog/1002", title: "Recetas" },
];

/**
 * Proveedor de desarrollo: autoriza al instante con credenciales de demo y
 * nunca contacta WordPress.com ni Shopify.
 */
export function createFakeSiteOAuthProvider(): SiteOAuthProvider {
  return {
    name: "fake",
    authorizeUrl(request) {
      const url = new URL(request.redirectUrl);
      url.searchParams.set("state", request.state);
      url.searchParams.set("code", `fake-${request.platform}-code`);
      if (request.platform === "shopify") url.searchParams.set("shop", request.shopDomain);
      return url.toString();
    },
    verifyCallback() {
      return true;
    },
    async exchange(request) {
      if (request.platform === "wordpress") {
        return { platform: "wordpress", accessToken: "fake-wpcom-token", siteId: "100200300", siteUrl: "https://demo-chizpa.wordpress.com" };
      }
      return { platform: "shopify", shopDomain: request.shopDomain, accessToken: "fake-shopify-token" };
    },
    async listShopifyBlogs() {
      return FAKE_SHOPIFY_BLOGS;
    },
  };
}
