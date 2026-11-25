import { createPublicFetch } from "@chizpa/scrape/safe-fetch";
import { Marked } from "marked";
import { hmacHex } from "./crypto";
import { assertPublicUrl } from "./safe-url";

/** Artículo listo para enviar al blog de la marca. */
export interface BlogArticle {
  id: string;
  title: string;
  slug: string;
  metaTitle: string | null;
  metaDescription: string | null;
  bodyMd: string;
  coverUrl: string | null;
}

/** Resultado de publicar: URL pública si el destino la informa. */
export interface BlogPublishResult {
  liveUrl: string | null;
}

/** Credenciales y destino ya descifrados de cada proveedor. */
export type BlogDestination =
  | { provider: "wordpress"; siteUrl: string; username: string; appPassword: string }
  | { provider: "wordpress-com"; siteId: string; siteUrl: string; accessToken: string }
  | { provider: "shopify"; shopDomain: string; accessToken: string; blogId: string }
  | { provider: "webhook"; url: string; secret: string }
  | { provider: "custom"; blogPageUrl: string };

/** Error del destino; `auth` indica credenciales inválidas o revocadas. */
export class BlogPublishError extends Error {
  constructor(
    message: string,
    readonly auth = false,
  ) {
    super(message);
    this.name = "BlogPublishError";
  }
}

export interface BlogClientOptions {
  timeoutMs: number;
  fetch?: typeof fetch;
  /** Valida que la URL sea pública (inyectable en pruebas). */
  checkUrl?: (url: string) => Promise<unknown>;
  now?: () => Date;
}

const SHOPIFY_API_VERSION = "2025-01";
/** REST v2 de los sitios de WordPress.com (OAuth). */
const WPCOM_API_URL = "https://public-api.wordpress.com/wp/v2/sites";
/** Blogs de Shopify que se listan para elegir destino. */
const SHOPIFY_BLOGS_LIMIT = 50;

const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Esquemas permitidos en enlaces e imágenes; sin esquema es una ruta relativa. */
const SAFE_URL_SCHEMES = new Set(["http", "https", "mailto"]);

/**
 * Indica si un `href`/`src` del Markdown es seguro de publicar: http(s),
 * mailto o una ruta relativa (nunca `javascript:`, `data:`, `vbscript:`…).
 * @param href Destino tal como lo escribió el texto.
 */
export function isSafeHref(href: string): boolean {
  // Los navegadores ignoran espacios y controles dentro del esquema («java\tscript:»).
  // eslint-disable-next-line no-control-regex
  const compact = href.replace(/[\u0000- \u007f-\u009f]/g, "");
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(compact)?.[1];
  return !scheme || SAFE_URL_SCHEMES.has(scheme.toLowerCase());
}

/** Markdown a HTML sin dejar pasar HTML crudo ni URLs peligrosas del texto generado. */
const markdown = new Marked({
  gfm: true,
  renderer: {
    html: ({ text }) => escapeHtml(text),
    // `false` = render por defecto de marked; si el destino no es seguro queda solo el texto.
    link(token) {
      return isSafeHref(token.href) ? false : this.parser.parseInline(token.tokens);
    },
    image(token) {
      return isSafeHref(token.href) ? false : escapeHtml(token.text);
    },
  },
});

/**
 * Convierte el cuerpo del artículo a HTML.
 * @param bodyMd Markdown.
 */
export function markdownToHtml(bodyMd: string): string {
  return markdown.parse(bodyMd, { async: false });
}

let publicFetch: typeof fetch | undefined;

/**
 * `fetch` compartido que solo conecta a IPs públicas, validadas al conectar
 * (cubre el DNS rebinding entre `checkUrl` y la petición).
 */
function pinnedFetch(): typeof fetch {
  publicFetch ??= createPublicFetch();
  return publicFetch;
}

/**
 * Cliente HTTP con timeout, sin seguir redirecciones y con validación de URL.
 * @param options Opciones del cliente.
 */
function httpClient(options: BlogClientOptions) {
  const doFetch = options.fetch ?? pinnedFetch();
  const check = options.checkUrl ?? assertPublicUrl;
  return async (url: string, init: RequestInit): Promise<Response> => {
    await check(url);
    let response: Response;
    try {
      response = await doFetch(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(options.timeoutMs) });
    } catch (error) {
      throw new BlogPublishError(`No pudimos contactar el destino: ${(error as Error).message}`);
    }
    if (response.status === 401 || response.status === 403) throw new BlogPublishError("El destino rechazó las credenciales.", true);
    if (!response.ok) throw new BlogPublishError(`El destino respondió ${response.status}.`);
    return response;
  };
}

/**
 * Lee el JSON de la respuesta sin fallar si viene vacía.
 * @param response Respuesta HTTP.
 */
async function jsonOrNull(response: Response): Promise<Record<string, unknown> | null> {
  const text = await response.text();
  try {
    return text ? (JSON.parse(text) as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * Envía el artículo al webhook del cliente firmado con HMAC-SHA256 sobre
 * `${timestamp}.${body}` (cabeceras `x-chizpa-timestamp` y `x-chizpa-signature`).
 * @param destination URL y secreto.
 * @param article Artículo.
 * @param options Cliente HTTP.
 */
async function publishToWebhook(
  destination: Extract<BlogDestination, { provider: "webhook" }>,
  article: BlogArticle,
  options: BlogClientOptions,
): Promise<BlogPublishResult> {
  const timestamp = String(Math.floor((options.now?.() ?? new Date()).getTime() / 1000));
  const body = JSON.stringify({ event: "article.published", article: { ...article, html: markdownToHtml(article.bodyMd) } });
  const response = await httpClient(options)(destination.url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-chizpa-timestamp": timestamp,
      "x-chizpa-signature": `sha256=${hmacHex(`${timestamp}.${body}`, destination.secret)}`,
    },
    body,
  });
  const data = await jsonOrNull(response);
  return { liveUrl: typeof data?.url === "string" ? data.url : null };
}

type WordPressDestination = Extract<BlogDestination, { provider: "wordpress" | "wordpress-com" }>;

/**
 * Base de la REST API y cabecera de autorización: application password en
 * un WordPress propio o token OAuth en WordPress.com.
 * @param destination Credenciales.
 */
function wordpressTarget(destination: WordPressDestination): { api: string; auth: string } {
  if (destination.provider === "wordpress-com") {
    return { api: `${WPCOM_API_URL}/${encodeURIComponent(destination.siteId)}`, auth: `Bearer ${destination.accessToken}` };
  }
  const basic = Buffer.from(`${destination.username}:${destination.appPassword.replace(/\s+/g, "")}`).toString("base64");
  return { api: `${destination.siteUrl}/wp-json/wp/v2`, auth: `Basic ${basic}` };
}

/**
 * Comprueba credenciales de WordPress (usuario con permiso de edición).
 * @param destination Sitio y credenciales.
 * @param options Cliente HTTP.
 * @returns Nombre del usuario.
 * @throws BlogPublishError si las credenciales no sirven.
 */
export async function verifyWordPress(destination: WordPressDestination, options: BlogClientOptions): Promise<{ name: string }> {
  const { api, auth } = wordpressTarget(destination);
  const response = await httpClient(options)(`${api}/users/me?context=edit`, { headers: { Authorization: auth } });
  const data = await jsonOrNull(response);
  const capabilities = (data?.capabilities ?? {}) as Record<string, boolean>;
  if (!capabilities.publish_posts) throw new BlogPublishError("El usuario de WordPress no puede publicar entradas.", true);
  return { name: typeof data?.name === "string" ? data.name : destination.siteUrl };
}

/**
 * Sube la portada a la biblioteca de medios de WordPress.
 * @returns Id del medio, o `null` si no hay portada.
 */
async function uploadWordPressCover(destination: WordPressDestination, article: BlogArticle, options: BlogClientOptions): Promise<number | null> {
  if (!article.coverUrl) return null;
  const image = await (options.fetch ?? fetch)(article.coverUrl, { signal: AbortSignal.timeout(options.timeoutMs) });
  if (!image.ok) return null;
  const type = image.headers.get("content-type") ?? "image/png";
  const { api, auth } = wordpressTarget(destination);
  const response = await httpClient(options)(`${api}/media`, {
    method: "POST",
    headers: {
      Authorization: auth,
      "Content-Type": type,
      "Content-Disposition": `attachment; filename="${article.slug}.${type.split("/")[1] ?? "png"}"`,
    },
    body: await image.arrayBuffer(),
  });
  const data = await jsonOrNull(response);
  return typeof data?.id === "number" ? data.id : null;
}

/** Publica en WordPress: portada, entrada publicada y extracto. */
async function publishToWordPress(destination: WordPressDestination, article: BlogArticle, options: BlogClientOptions): Promise<BlogPublishResult> {
  const featured = await uploadWordPressCover(destination, article, options);
  const { api, auth } = wordpressTarget(destination);
  const response = await httpClient(options)(`${api}/posts`, {
    method: "POST",
    headers: { Authorization: auth, "Content-Type": "application/json" },
    body: JSON.stringify({
      title: article.title,
      slug: article.slug,
      content: markdownToHtml(article.bodyMd),
      excerpt: article.metaDescription ?? "",
      status: "publish",
      ...(featured ? { featured_media: featured } : {}),
    }),
  });
  const data = await jsonOrNull(response);
  return { liveUrl: typeof data?.link === "string" ? data.link : null };
}

/**
 * Llama a la Admin GraphQL de Shopify.
 * @throws BlogPublishError si responde con errores.
 */
async function shopifyGraphql(
  destination: Pick<Extract<BlogDestination, { provider: "shopify" }>, "shopDomain" | "accessToken">,
  query: string,
  variables: Record<string, unknown>,
  options: BlogClientOptions,
): Promise<Record<string, unknown>> {
  const response = await httpClient(options)(`https://${destination.shopDomain}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`, {
    method: "POST",
    headers: { "X-Shopify-Access-Token": destination.accessToken, "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  const data = await jsonOrNull(response);
  const errors = data?.errors as { message: string }[] | undefined;
  if (errors?.length) throw new BlogPublishError(`Shopify: ${errors[0]!.message}`);
  return (data?.data ?? {}) as Record<string, unknown>;
}

const blogGid = (blogId: string) => (blogId.startsWith("gid://") ? blogId : `gid://shopify/Blog/${blogId}`);

/**
 * Comprueba el token de Shopify y que el blog exista.
 * @returns Título del blog.
 * @throws BlogPublishError si el token o el blog no sirven.
 */
export async function verifyShopify(
  destination: Extract<BlogDestination, { provider: "shopify" }>,
  options: BlogClientOptions,
): Promise<{ name: string }> {
  const data = await shopifyGraphql(destination, "query($id: ID!) { blog(id: $id) { title } }", { id: blogGid(destination.blogId) }, options);
  const blog = data.blog as { title: string } | null;
  if (!blog) throw new BlogPublishError("No encontramos ese blog en la tienda.");
  return { name: blog.title };
}

/**
 * Blogs de la tienda, para elegir dónde publicar tras el OAuth.
 * @param store Dominio y token de la tienda.
 * @param options Cliente HTTP.
 * @returns Id (gid) y título de cada blog.
 * @throws BlogPublishError si el token no sirve.
 */
export async function listShopifyBlogs(
  store: { shopDomain: string; accessToken: string },
  options: BlogClientOptions,
): Promise<{ id: string; title: string }[]> {
  const data = await shopifyGraphql(store, "query($first: Int!) { blogs(first: $first) { nodes { id title } } }", { first: SHOPIFY_BLOGS_LIMIT }, options);
  const nodes = (data.blogs as { nodes?: { id: string; title: string }[] } | undefined)?.nodes;
  return (nodes ?? []).map((node) => ({ id: node.id, title: node.title }));
}

/** Publica en Shopify con `articleCreate`. */
async function publishToShopify(
  destination: Extract<BlogDestination, { provider: "shopify" }>,
  article: BlogArticle,
  options: BlogClientOptions,
): Promise<BlogPublishResult> {
  const data = await shopifyGraphql(
    destination,
    `mutation($article: ArticleCreateInput!) {
      articleCreate(article: $article) { article { handle blog { handle } } userErrors { message } }
    }`,
    {
      article: {
        blogId: blogGid(destination.blogId),
        title: article.title,
        handle: article.slug,
        body: markdownToHtml(article.bodyMd),
        summary: article.metaDescription ?? undefined,
        isPublished: true,
        author: { name: "Chizpa" },
        ...(article.coverUrl ? { image: { url: article.coverUrl, altText: article.title } } : {}),
      },
    },
    options,
  );
  const result = data.articleCreate as { article: { handle: string; blog: { handle: string } } | null; userErrors: { message: string }[] };
  if (!result?.article) throw new BlogPublishError(`Shopify: ${result?.userErrors[0]?.message ?? "no creó el artículo"}`);
  return { liveUrl: `https://${destination.shopDomain}/blogs/${result.article.blog.handle}/${result.article.handle}` };
}

/**
 * Publica el artículo en el destino de la marca. El destino `custom` no recibe
 * un envío: el sitio del cliente lee los artículos publicados con su clave.
 * @param destination Destino descifrado.
 * @param article Artículo.
 * @param options Cliente HTTP.
 * @throws BlogPublishError si el destino falla.
 */
export async function publishBlogArticle(
  destination: BlogDestination,
  article: BlogArticle,
  options: BlogClientOptions,
): Promise<BlogPublishResult> {
  if (destination.provider === "webhook") return publishToWebhook(destination, article, options);
  if (destination.provider === "wordpress" || destination.provider === "wordpress-com") return publishToWordPress(destination, article, options);
  if (destination.provider === "shopify") return publishToShopify(destination, article, options);
  return { liveUrl: `${destination.blogPageUrl}/${article.slug}` };
}
