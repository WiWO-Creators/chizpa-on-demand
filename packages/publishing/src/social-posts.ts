/**
 * Ciclo de vida de los posts sociales, compartido por la app (revisión), el
 * agente (crea borradores) y el worker (publica los vencidos).
 *
 * needs_review ──approve──▶ scheduled ──(worker)──▶ publishing ──▶ published | failed
 *      ▲                        │
 *      └────────cancel──────────┘
 */
import { type Database, schema } from "@chizpa/db";
import type { PublishResult } from "@chizpa/integrations";
import {
  AppError,
  captionLength,
  type CreateSocialPostInput,
  EDITABLE_POST_STATUSES,
  isSchedulable,
  mediaKindOf,
  platformLabel,
  platformLimits,
  postTypesFor,
  type PublishFromLibraryInput,
  type UpdateSocialPostInput,
} from "@chizpa/shared";
import { and, asc, eq, gte, inArray, isNull, lt, ne, sql } from "drizzle-orm";
import { type BrandNotice, notifyBrands } from "./notifications";

const { socialPosts, socialPostAssets, creativeAssets, integrationAccounts } = schema;

export type SocialPostRow = typeof socialPosts.$inferSelect;
export type IntegrationAccountRow = typeof integrationAccounts.$inferSelect;

/** Tipos de asset que se pueden publicar en redes. */
const PUBLISHABLE_TYPES = ["image", "carousel", "video"] as const;
/** Publicaciones atascadas sin respuesta del proveedor pasan a fallidas. */
export const STUCK_PUBLISHING_MS = 30 * 60_000;

/** Media de un post en orden. */
export interface PostMedia {
  assetId: string;
  assetType: string;
  fileKey: string | null;
  thumbKey: string | null;
  mime: string | null;
}

export interface PostWithRelations {
  post: SocialPostRow;
  account: IntegrationAccountRow | null;
  media: PostMedia[];
}

/**
 * Cuenta conectada de la marca para una red.
 * @param db Conexión.
 * @param brandId Marca.
 * @param platform Red.
 */
export async function connectedAccount(db: Database, brandId: string, platform: string): Promise<IntegrationAccountRow | null> {
  const [account] = await db
    .select()
    .from(integrationAccounts)
    .where(and(eq(integrationAccounts.brandId, brandId), eq(integrationAccounts.provider, platform),eq(integrationAccounts.status, "connected")))
    .orderBy(asc(integrationAccounts.createdAt))
    .limit(1);
  return account ?? null;
}

/**
 * Crea un post en revisión con los assets indicados.
 * @param db Conexión.
 * @param brandId Marca (acceso validado).
 * @param input Datos validados.
 * @param sourceThreadId Hilo del agente que lo creó.
 * @throws AppError VALIDATION si algún asset no es de la marca o no se puede publicar.
 */
export async function createSocialPost(db: Database, brandId: string, input: CreateSocialPostInput, sourceThreadId: string | null = null): Promise<SocialPostRow> {
  const assets = input.assetIds.length === 0
    ? []
    : await db
        .select({ id: creativeAssets.id })
        .from(creativeAssets)
        .where(
          and(
            eq(creativeAssets.brandId, brandId),
            inArray(creativeAssets.id, input.assetIds),
            inArray(creativeAssets.assetType, [...PUBLISHABLE_TYPES]),
            eq(creativeAssets.status, "ready"),
            isNull(creativeAssets.deletedAt),
          ),
        );
  if (assets.length !== new Set(input.assetIds).size) throw new AppError("VALIDATION", "Algún asset no existe, no está listo o no se puede publicar.");
  const account = await connectedAccount(db, brandId, input.platform);
  return db.transaction(async (tx) => {
    const [post] = await tx
      .insert(socialPosts)
      .values({
        brandId,
        accountId: account?.id ?? null,
        platform: input.platform,
        postType: input.postType,
        caption: input.caption,
        scheduledAt: new Date(input.scheduledAt),
        sourceThreadId,
      })
      .returning();
    if (input.assetIds.length > 0) await tx.insert(socialPostAssets).values(input.assetIds.map((assetId, position) => ({ postId: post!.id, assetId, position })));
    return post!;
  });
}

/**
 * Primera hora en punto con al menos una hora de margen; el usuario la ajusta
 * en la revisión antes de aprobar.
 * @param now Momento de referencia.
 */
export function defaultPublishSlot(now: Date): Date {
  const slot = new Date(now.getTime() + 60 * 60_000);
  slot.setUTCMinutes(0, 0, 0);
  return slot.getTime() - now.getTime() < 60 * 60_000 ? new Date(slot.getTime() + 60 * 60_000) : slot;
}

/**
 * Publicar desde la Library: un post en revisión por red con los mismos
 * assets. No publica ni programa; el usuario revisa y aprueba cada uno.
 * @param db Conexión.
 * @param brandId Marca (acceso validado).
 * @param input Redes, formato y assets validados.
 * @param now Momento de referencia para la fecha propuesta.
 * @returns Posts creados, en el orden de las redes.
 * @throws AppError VALIDATION si los assets no forman una media publicable o alguna red no admite el formato.
 */
export async function createPostsFromLibrary(db: Database, brandId: string, input: PublishFromLibraryInput, now: Date = new Date()): Promise<SocialPostRow[]> {
  const rows = await db
    .select({ id: creativeAssets.id, type: creativeAssets.assetType })
    .from(creativeAssets)
    .where(and(eq(creativeAssets.brandId, brandId), inArray(creativeAssets.id, input.assetIds), eq(creativeAssets.status, "ready"), isNull(creativeAssets.deletedAt)));
  const types = input.assetIds.map((id) => rows.find((row) => row.id === id)?.type);
  if (types.some((type) => type === undefined)) throw new AppError("VALIDATION", "Algún asset no existe o no está listo.");
  const kind = mediaKindOf(types as string[]);
  if (!kind) throw new AppError("VALIDATION", "Esta selección no se puede publicar. Elige imágenes o videos.");
  const unsupported = input.platforms.filter((platform) => !postTypesFor(platform, kind).includes(input.postType));
  if (unsupported.length) throw new AppError("VALIDATION", `El formato no está disponible en: ${unsupported.join(", ")}.`);
  const scheduledAt = defaultPublishSlot(now).toISOString();
  const posts: SocialPostRow[] = [];
  for (const platform of input.platforms) {
    posts.push(await createSocialPost(db, brandId, { platform, postType: input.postType, caption: input.caption, scheduledAt, assetIds: input.assetIds }));
  }
  return posts;
}

/**
 * Carga cuentas y media de varios posts.
 * @param db Conexión.
 * @param posts Posts.
 */
async function withRelations(db: Database, posts: SocialPostRow[]): Promise<PostWithRelations[]> {
  if (posts.length === 0) return [];
  const postIds = posts.map((post) => post.id);
  const accountIds = [...new Set(posts.flatMap((post) => (post.accountId ? [post.accountId] : [])))];
  const [media, accounts] = await Promise.all([
    db
      .select({
        postId: socialPostAssets.postId,
        assetId: creativeAssets.id,
        assetType: creativeAssets.assetType,
        fileKey: creativeAssets.fileKey,
        thumbKey: creativeAssets.thumbKey,
        mime: creativeAssets.mime,
      })
      .from(socialPostAssets)
      .innerJoin(creativeAssets, eq(creativeAssets.id, socialPostAssets.assetId))
      .where(inArray(socialPostAssets.postId, postIds))
      .orderBy(asc(socialPostAssets.position)),
    accountIds.length ? db.select().from(integrationAccounts).where(inArray(integrationAccounts.id, accountIds)) : Promise.resolve([]),
  ]);
  return posts.map((post) => ({
    post,
    account: accounts.find((account) => account.id === post.accountId) ?? null,
    media: media.filter((entry) => entry.postId === post.id).map(({ postId: _postId, ...rest }) => rest),
  }));
}

/**
 * Posts de la marca programados dentro del rango.
 * @param db Conexión.
 * @param brandId Marca.
 * @param from Inicio (incluido).
 * @param to Fin (excluido).
 */
export async function listPostsInRange(db: Database, brandId: string, from: Date, to: Date): Promise<PostWithRelations[]> {
  const posts = await db
    .select()
    .from(socialPosts)
    .where(and(eq(socialPosts.brandId, brandId), gte(socialPosts.scheduledAt, from), lt(socialPosts.scheduledAt, to)))
    .orderBy(asc(socialPosts.scheduledAt));
  return withRelations(db, posts);
}

/**
 * Un post de la marca con sus relaciones.
 * @param db Conexión.
 * @param brandId Marca.
 * @param postId Post.
 * @throws AppError NOT_FOUND si no es de la marca.
 */
export async function getPost(db: Database, brandId: string, postId: string): Promise<PostWithRelations> {
  const [post] = await db.select().from(socialPosts).where(and(eq(socialPosts.id, postId), eq(socialPosts.brandId, brandId)));
  if (!post) throw new AppError("NOT_FOUND", "Post no encontrado.");
  return (await withRelations(db, [post]))[0]!;
}

/**
 * Edita caption y/o fecha de un post que aún no se programó.
 * @param db Conexión.
 * @param brandId Marca.
 * @param postId Post.
 * @param input Cambios.
 * @throws AppError SCHEDULE_IN_PAST si la fecha ya pasó; VALIDATION si el caption supera el límite de la red; CONFLICT si ya no es editable.
 */
export async function updatePost(db: Database, brandId: string, postId: string, input: UpdateSocialPostInput): Promise<PostWithRelations> {
  const current = await getPost(db, brandId, postId);
  if (input.scheduledAt && !isSchedulable(input.scheduledAt)) throw new AppError("SCHEDULE_IN_PAST", "Elige una fecha futura.");
  const platform = current.post.platform;
  const { captionLimit } = platformLimits(platform);
  if (input.caption !== undefined && captionLength(input.caption, platform) > captionLimit) {
    throw new AppError("VALIDATION", `El caption supera el límite de ${platformLabel(platform)} (${captionLimit}).`, {
      reason: "captionLimit",
    });
  }
  const editable = [...EDITABLE_POST_STATUSES, ...(input.caption === undefined ? (["scheduled"] as const) : [])];
  const [updated] = await db
    .update(socialPosts)
    .set({
      ...(input.caption !== undefined ? { caption: input.caption } : {}),
      ...(input.scheduledAt ? { scheduledAt: new Date(input.scheduledAt) } : {}),
      updatedAt: new Date(),
    })
    .where(and(eq(socialPosts.id, current.post.id), inArray(socialPosts.status, editable)))
    .returning();
  if (!updated) throw new AppError("CONFLICT", "El post ya no se puede editar.");
  return { ...current, post: updated };
}

/**
 * Aprueba y programa un post. Necesita la cuenta conectada y una fecha futura.
 * @param db Conexión.
 * @param brandId Marca.
 * @param postId Post.
 * @throws AppError ACCOUNT_REQUIRED, SCHEDULE_IN_PAST o CONFLICT.
 */
export async function approvePost(db: Database, brandId: string, postId: string): Promise<PostWithRelations> {
  const current = await getPost(db, brandId, postId);
  const account = current.account?.status === "connected" ? current.account : await connectedAccount(db, brandId, current.post.platform);
  if (!account) throw new AppError("ACCOUNT_REQUIRED", "Conecta la cuenta antes de programar.", { platform: current.post.platform });
  if (!current.post.scheduledAt || !isSchedulable(current.post.scheduledAt)) throw new AppError("SCHEDULE_IN_PAST", "Elige una fecha futura.");
  const [updated] = await db
    .update(socialPosts)
    .set({ status: "scheduled", accountId: account.id, error: null, updatedAt: new Date() })
    .where(and(eq(socialPosts.id, postId), inArray(socialPosts.status, [...EDITABLE_POST_STATUSES])))
    .returning();
  if (!updated) throw new AppError("CONFLICT", "El post ya no se puede programar.");
  return { ...current, post: updated, account };
}

/**
 * Cancela la programación: el post vuelve a revisión.
 * @param db Conexión.
 * @param brandId Marca.
 * @param postId Post.
 * @throws AppError CONFLICT si ya se está publicando.
 */
export async function cancelPost(db: Database, brandId: string, postId: string): Promise<PostWithRelations> {
  const current = await getPost(db, brandId, postId);
  const [updated] = await db
    .update(socialPosts)
    .set({ status: "needs_review", updatedAt: new Date() })
    .where(and(eq(socialPosts.id, postId), eq(socialPosts.status, "scheduled")))
    .returning();
  if (!updated) throw new AppError("CONFLICT", "El post ya no está programado.");
  return { ...current, post: updated };
}

/**
 * Borra un post que no se está publicando.
 * @param db Conexión.
 * @param brandId Marca.
 * @param postId Post.
 * @throws AppError CONFLICT si se está publicando.
 */
export async function deletePost(db: Database, brandId: string, postId: string): Promise<void> {
  await getPost(db, brandId, postId);
  const deleted = await db
    .delete(socialPosts)
    .where(and(eq(socialPosts.id, postId), sql`${socialPosts.status} <> 'publishing'`))
    .returning({ id: socialPosts.id });
  if (deleted.length === 0) throw new AppError("CONFLICT", "El post se está publicando.");
}

/**
 * Toma los posts vencidos para publicarlos. `SKIP LOCKED` permite varios
 * workers sin publicar dos veces el mismo post.
 * @param db Conexión.
 * @param now Momento de corte.
 * @param limit Máximo por pasada.
 */
export async function claimDuePosts(db: Database, now: Date, limit: number): Promise<SocialPostRow[]> {
  const due = db
    .select({ id: socialPosts.id })
    .from(socialPosts)
    .where(and(eq(socialPosts.status, "scheduled"), lt(socialPosts.scheduledAt, now)))
    .orderBy(asc(socialPosts.scheduledAt))
    .limit(limit)
    .for("update", { skipLocked: true });
  return db.update(socialPosts).set({ status: "publishing", updatedAt: now }).where(inArray(socialPosts.id, due)).returning();
}

/**
 * Guarda el resultado del proveedor.
 * @param db Conexión.
 * @param postId Post.
 * @param result Respuesta del proveedor.
 */
export async function recordPublishResult(db: Database, postId: string, result: PublishResult): Promise<void> {
  const rows = await db
    .update(socialPosts)
    .set({
      status: result.status,
      externalPostId: result.externalPostId,
      externalUrl: result.url,
      error: result.error,
      publishedAt: result.status === "published" ? new Date() : null,
      updatedAt: new Date(),
    })
    .where(eq(socialPosts.id, postId))
    .returning(POST_NOTICE_FIELDS);
  if (result.status !== "publishing") await notifyBrands(db, rows.map(postNotice));
}

/**
 * Marca un post como fallido.
 * @param db Conexión.
 * @param postId Post.
 * @param error Mensaje para el usuario.
 */
export async function failPost(db: Database, postId: string, error: string): Promise<void> {
  const rows = await db
    .update(socialPosts)
    .set({ status: "failed", error, updatedAt: new Date() })
    .where(eq(socialPosts.id, postId))
    .returning(POST_NOTICE_FIELDS);
  await notifyBrands(db, rows.map(postNotice));
}

/**
 * Posts que quedaron en `publishing` sin respuesta (worker caído antes de
 * llamar al proveedor). No se reintentan solos para no duplicar publicaciones.
 * @param db Conexión.
 * @param now Momento de referencia.
 * @returns Cantidad marcada como fallida.
 */
export async function failStuckPosts(db: Database, now: Date): Promise<number> {
  const stuck = await db
    .update(socialPosts)
    .set({ status: "failed", error: "La publicación se interrumpió. Revisa el post y vuelve a programarlo.", updatedAt: now })
    .where(and(eq(socialPosts.status, "publishing"), isNull(socialPosts.externalPostId), lt(socialPosts.updatedAt, new Date(now.getTime() - STUCK_PUBLISHING_MS))))
    .returning(POST_NOTICE_FIELDS);
  await notifyBrands(db, stuck.map(postNotice));
  return stuck.length;
}

/** Evento de Zernio ya verificado. */
export interface PostWebhookEvent {
  event: string;
  post: { id: string; platforms: { status: string; publishedUrl?: string; error?: string }[]; metadata?: Record<string, string> };
}

/**
 * Registra un evento de webhook como procesado; solo el primero lo consigue.
 * @param db Conexión.
 * @param eventId ID estable del evento (igual en cada reintento).
 * @param type Tipo de evento.
 * @returns `true` si es la primera vez que se ve; `false` si es un reintento.
 */
export async function claimWebhookEvent(db: Database, eventId: string, type: string): Promise<boolean> {
  const claimed = await db
    .insert(schema.webhookEvents)
    .values({ id: eventId, type })
    .onConflictDoNothing()
    .returning({ id: schema.webhookEvents.id });
  return claimed.length > 0;
}

/**
 * Libera un evento reclamado cuya aplicación falló, para que Zernio lo reintente.
 * @param db Conexión.
 * @param eventId ID del evento.
 */
export async function releaseWebhookEvent(db: Database, eventId: string): Promise<void> {
  await db.delete(schema.webhookEvents).where(eq(schema.webhookEvents.id, eventId));
}

const WEBHOOK_STATUS: Record<string, "published" | "failed" | "partial"> = {
  "post.published": "published",
  "post.failed": "failed",
  "post.partial": "partial",
};

/**
 * Aplica el estado final que informa Zernio a un post propio.
 * @param db Conexión.
 * @param payload Evento verificado.
 * @returns `true` si actualizó algún post.
 */
export async function applyPostWebhook(db: Database, payload: PostWebhookEvent): Promise<boolean> {
  const status = WEBHOOK_STATUS[payload.event];
  if (!status) return false;
  const target = payload.post.platforms[0];
  const updated = await db
    .update(socialPosts)
    .set({
      status,
      externalUrl: target?.publishedUrl ?? null,
      error: status === "published" ? null : (target?.error ?? "La red rechazó la publicación."),
      publishedAt: status === "published" ? new Date() : null,
      updatedAt: new Date(),
    })
    // Zernio puede repetir el evento: solo cuenta (y notifica) el cambio real.
    .where(and(eq(socialPosts.externalPostId, payload.post.id), ne(socialPosts.status, status)))
    .returning(POST_NOTICE_FIELDS);
  await notifyBrands(db, updated.map(postNotice));
  return updated.length > 0;
}

const POST_NOTICE_FIELDS = {
  id: socialPosts.id,
  brandId: socialPosts.brandId,
  status: socialPosts.status,
  caption: socialPosts.caption,
  platform: socialPosts.platform,
};

/**
 * Notificación de un post que llegó a un estado final.
 * @param post Campos devueltos por la actualización.
 */
function postNotice(post: { id: string; brandId: string; status: string; caption: string; platform: string }): BrandNotice {
  const kind = post.status === "published" ? "post_published" : "post_failed";
  return { brandId: post.brandId, kind, entityId: post.id, label: post.caption, provider: post.platform };
}
