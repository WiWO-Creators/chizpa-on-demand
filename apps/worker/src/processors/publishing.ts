/**
 * Publicación de posts sociales vencidos. Cada minuto toma los `scheduled`
 * cuya hora pasó, los publica vía el proveedor social y guarda el resultado.
 */
import { SocialProviderError, type PublishRequest } from "@chizpa/integrations";
import type { PublishingJob } from "@chizpa/jobs";
import { platformSpec } from "@chizpa/shared";
import {
  accountDestination,
  claimDueArticles,
  claimDuePosts,
  expireSocialAccount,
  failPost,
  failStuckArticles,
  failStuckPosts,
  getPost,
  recordPublishResult,
  type SocialPostRow,
} from "@chizpa/publishing";
import type { WorkerDeps } from "../deps";
import { publishArticle } from "./seo";

/** Cada cuánto corre cada pasada (cron con segundos). */
export const PUBLISHING_SCHEDULE: Record<PublishingJob["task"], string> = {
  social: "0 * * * * *",
  seo: "30 * * * * *",
};

/** Posts por pasada; el resto queda para la siguiente. */
const CLAIM_BATCH = 20;
/** Status HTTP de Zernio que indican credenciales vencidas. */
const AUTH_STATUSES = new Set([401, 403]);
/** Redes que no publican sin un destino elegido, con el error que ve el usuario. */
const DESTINATION_REQUIRED: Partial<Record<string, string>> = {
  facebook: "Elige la página de Facebook en Integraciones y vuelve a programar el post.",
  pinterest: "Elige el tablero de Pinterest en Integraciones y vuelve a programar el post.",
};

/**
 * Arma el pedido al proveedor con URLs de lectura de cada asset.
 * @param deps Dependencias.
 * @param post Post tomado.
 * @returns Pedido, o un error legible si falta la cuenta o la media.
 */
async function buildRequest(deps: WorkerDeps, post: SocialPostRow): Promise<PublishRequest | { error: string }> {
  const { account, media } = await getPost(deps.db, post.brandId, post.id);
  if (!account?.externalAccountId || account.status !== "connected") return { error: "La cuenta se desconectó. Reconéctala y vuelve a programar el post." };
  if (DESTINATION_REQUIRED[post.platform] && !accountDestination(account)) return { error: DESTINATION_REQUIRED[post.platform]! };
  const files = media.filter((entry) => entry.fileKey);
  if (files.length === 0 && !platformSpec(post.platform).textOnly) return { error: "El post no tiene imágenes ni videos disponibles." };
  return {
    accountId: account.externalAccountId,
    platform: post.platform,
    caption: post.caption,
    media: await Promise.all(
      files.map(async (entry) => ({ type: entry.assetType === "video" ? ("video" as const) : ("image" as const), url: await deps.storage.url(entry.fileKey!) })),
    ),
    metadata: { postId: post.id, brandId: post.brandId },
  };
}

/**
 * Publica un post ya tomado; cualquier error queda guardado en el post.
 * @param deps Dependencias.
 * @param post Post en `publishing`.
 */
export async function publishPost(deps: WorkerDeps, post: SocialPostRow): Promise<void> {
  const request = await buildRequest(deps, post);
  if ("error" in request) return failPost(deps.db, post.id, request.error);
  try {
    await recordPublishResult(deps.db, post.id, await deps.social.publish(request));
  } catch (error) {
    deps.log.warn({ err: error, postId: post.id }, "falló la publicación");
    const expired = error instanceof SocialProviderError && AUTH_STATUSES.has(error.status);
    if (expired) await expireSocialAccount(deps.db, request.accountId);
    await failPost(deps.db, post.id, expired ? "La cuenta perdió el acceso. Reconéctala y vuelve a programar el post." : "La red no aceptó la publicación. Intenta de nuevo.");
  }
}

/**
 * Pasada de publicación.
 * @param deps Dependencias.
 * @param job Tarea.
 * @param now Momento de corte (inyectable en pruebas).
 * @returns Posts procesados.
 */
export async function processPublishing(deps: WorkerDeps, job: PublishingJob, now: Date = new Date()): Promise<number> {
  switch (job.task) {
    case "social": {
      await failStuckPosts(deps.db, now);
      const posts = await claimDuePosts(deps.db, now, CLAIM_BATCH);
      for (const post of posts) await publishPost(deps, post);
      return posts.length;
    }
    case "seo": {
      await failStuckArticles(deps.db, now);
      const articles = await claimDueArticles(deps.db, now, CLAIM_BATCH);
      for (const article of articles) await publishArticle(deps, article);
      return articles.length;
    }
  }
}
