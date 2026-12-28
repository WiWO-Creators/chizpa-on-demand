import "server-only";
import {
  assertPublicUrl,
  BlogPublishError,
  credentialKeysFromEnv,
  UnsafeUrlError,
  verifyShopify,
  verifyWordPress,
} from "@chizpa/integrations";
import {
  type ArticleWithBlog,
  type SealedSeoConnection,
  sealSeoConnection,
  type SeoConnectionRow,
} from "@chizpa/publishing";
import { AppError, type SeoConnectionInput } from "@chizpa/shared";
import { storage } from "./storage";

/** Tiempo máximo para comprobar credenciales al conectar. */
const VERIFY_TIMEOUT_MS = 10_000;

/** Artículo del calendario SEO con el contenido de su blog. */
export interface SeoArticleView {
  id: string;
  status: string;
  scheduledAt: string | null;
  publishedAt: string | null;
  liveUrl: string | null;
  error: string | null;
  keyword: string | null;
  format: string | null;
  topic: string;
  blogAssetId: string | null;
  title: string;
  metaTitle: string | null;
  metaDescription: string | null;
  slug: string | null;
  bodyMd: string;
  coverUrl: string | null;
}

/**
 * Vista de un artículo con la URL de su portada.
 * @param entry Artículo y blog.
 */
export async function toArticleView({
  article,
  blog,
}: ArticleWithBlog): Promise<SeoArticleView> {
  return {
    id: article.id,
    status: article.status,
    scheduledAt: article.scheduledAt?.toISOString() ?? null,
    publishedAt: article.publishedAt?.toISOString() ?? null,
    liveUrl: article.liveUrl,
    error: article.error,
    keyword: article.keyword,
    format: article.format,
    topic: article.topic,
    blogAssetId: article.blogAssetId,
    title: blog?.title ?? article.topic,
    metaTitle: blog?.metaTitle ?? null,
    metaDescription: blog?.metaDescription ?? null,
    slug: blog?.slug ?? null,
    bodyMd: blog?.bodyMd ?? "",
    coverUrl: blog?.coverKey ? await storage().url(blog.coverKey) : null,
  };
}

/**
 * Comprueba que el destino sea público y que las credenciales sirvan.
 * El destino `custom` no recibe envíos, así que no se contacta.
 * @param input Datos del formulario.
 * @throws AppError VALIDATION si la URL o las credenciales no sirven.
 */
async function verifyDestination(input: SeoConnectionInput): Promise<void> {
  const options = { timeoutMs: VERIFY_TIMEOUT_MS };
  try {
    if (input.provider === "webhook") await assertPublicUrl(input.url);
    if (input.provider === "wordpress") await verifyWordPress(input, options);
    if (input.provider === "shopify") await verifyShopify(input, options);
  } catch (error) {
    if (error instanceof UnsafeUrlError) {
      throw new AppError("VALIDATION", error.message, { reason: "unsafeUrl" });
    }
    if (error instanceof BlogPublishError) {
      throw new AppError("VALIDATION", error.message, {
        reason: error.auth ? "credentials" : "unreachable",
      });
    }
    throw error;
  }
}

/**
 * Verifica y cifra una conexión de blog lista para guardar.
 * @param input Datos validados.
 * @param existing Conexión anterior de la marca.
 * @returns Valores sellados y el secreto del webhook generado (si aplica).
 * @throws AppError VALIDATION si el destino no sirve; INTERNAL si falta la clave.
 */
export async function prepareSeoConnection(
  input: SeoConnectionInput,
  existing: SeoConnectionRow | null,
): Promise<{ sealed: SealedSeoConnection; webhookSecret: string | null }> {
  const keys = credentialKeysFromEnv(process.env);
  if (!keys && input.provider !== "custom") {
    throw new AppError("INTERNAL", "Falta CREDENTIALS_ENCRYPTION_KEY.");
  }
  await verifyDestination(input);
  return sealSeoConnection(input, keys ?? "", existing);
}
