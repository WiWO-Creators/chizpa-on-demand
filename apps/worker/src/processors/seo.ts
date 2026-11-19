/**
 * Publicación de artículos SEO vencidos en el blog conectado de cada marca.
 */
import { slugify } from "@chizpa/ai";
import { type BlogArticle, BlogPublishError } from "@chizpa/integrations";
import {
  failArticle,
  getArticle,
  getSeoConnection,
  needsShopifyBlog,
  recordArticlePublished,
  type SeoArticleRow,
  type SeoConnectionRow,
  seoDestination,
  setSeoConnectionError,
} from "@chizpa/publishing";
import type { WorkerDeps } from "../deps";

const NO_CONNECTION = "Conecta tu blog en Integraciones y vuelve a programar el artículo.";
const NO_SHOPIFY_BLOG = "Elige el blog de Shopify en Integraciones y vuelve a programar el artículo.";
const AUTH_LOST = "El blog rechazó las credenciales. Reconéctalo y vuelve a programar el artículo.";

/**
 * Arma el artículo a enviar con la URL pública de su portada.
 * @returns Artículo, o un error legible si el blog ya no existe.
 */
async function buildArticle(deps: WorkerDeps, row: SeoArticleRow): Promise<BlogArticle | { error: string }> {
  const { blog } = await getArticle(deps.db, row.brandId, row.id);
  if (!blog) return { error: "El blog de este artículo ya no está en la Library." };
  return {
    id: row.id,
    title: blog.title,
    slug: blog.slug || slugify(blog.title),
    metaTitle: blog.metaTitle,
    metaDescription: blog.metaDescription,
    bodyMd: blog.bodyMd,
    coverUrl: blog.coverKey ? await deps.storage.url(blog.coverKey) : null,
  };
}

/**
 * Conexión utilizable de la marca.
 * @returns Conexión, o un error legible si falta o no hay clave para descifrarla.
 */
async function usableConnection(deps: WorkerDeps, brandId: string): Promise<SeoConnectionRow | { error: string }> {
  const connection = await getSeoConnection(deps.db, brandId);
  if (!connection) return { error: NO_CONNECTION };
  if (needsShopifyBlog(connection)) return { error: NO_SHOPIFY_BLOG };
  if (connection.secretEnc && !deps.blog.credentialsKey) {
    deps.log.error("falta CREDENTIALS_ENCRYPTION_KEY para publicar en blogs");
    return { error: "No pudimos publicar el artículo. Intenta de nuevo más tarde." };
  }
  return connection;
}

/**
 * Publica un artículo ya tomado; cualquier error queda guardado en el artículo
 * y, si son credenciales, también en la conexión.
 * @param deps Dependencias.
 * @param row Artículo en `publishing`.
 */
export async function publishArticle(deps: WorkerDeps, row: SeoArticleRow): Promise<void> {
  const connection = await usableConnection(deps, row.brandId);
  if ("error" in connection) return failArticle(deps.db, row.id, connection.error);
  const article = await buildArticle(deps, row);
  if ("error" in article) return failArticle(deps.db, row.id, article.error);
  try {
    const result = await deps.blog.publish(seoDestination(connection, deps.blog.credentialsKey ?? ""), article);
    await recordArticlePublished(deps.db, row.id, result.liveUrl);
    if (connection.config.lastError) await setSeoConnectionError(deps.db, row.brandId, null);
  } catch (error) {
    deps.log.warn({ err: error, articleId: row.id }, "falló la publicación del artículo");
    const auth = error instanceof BlogPublishError && error.auth;
    if (auth) await setSeoConnectionError(deps.db, row.brandId, AUTH_LOST);
    await failArticle(deps.db, row.id, auth ? AUTH_LOST : "El blog no aceptó el artículo. Intenta de nuevo.");
  }
}
