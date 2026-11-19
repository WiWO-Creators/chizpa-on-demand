import { type Database, schema } from "@chizpa/db";
import {
  AppError,
  type CreateSeoArticleInput,
  EDITABLE_ARTICLE_STATUSES,
  isSchedulable,
  SEO_BLOG_FIELDS,
  SEO_PLAN_WEEKS,
  type SeoArticleStatus,
  type SeoProvider,
  type UpdateSeoArticleInput,
} from "@chizpa/shared";
import { and, asc, desc, eq, gte, inArray, isNull, lt, sql } from "drizzle-orm";
import { type BrandNotice, notifyBrands } from "./notifications";
import { nextCronRun } from "./scheduled-tasks";
import { STUCK_PUBLISHING_MS } from "./social-posts";

const { seoArticles, seoConnections, seoPlans, blogAssets, creativeAssets } = schema;

export type SeoArticleRow = typeof seoArticles.$inferSelect;
export type SeoConnectionRow = typeof seoConnections.$inferSelect;

/** Contenido del blog asociado al artículo. */
export interface ArticleBlog {
  assetId: string;
  title: string;
  metaTitle: string | null;
  metaDescription: string | null;
  slug: string | null;
  bodyMd: string;
  coverKey: string | null;
}

export interface ArticleWithBlog {
  article: SeoArticleRow;
  blog: ArticleBlog | null;
}

const editable = [...EDITABLE_ARTICLE_STATUSES] as SeoArticleStatus[];

/**
 * Agrega el blog (y la clave de su portada) a cada artículo.
 * @param db Base.
 * @param articles Artículos.
 */
async function withBlog(db: Database, articles: SeoArticleRow[]): Promise<ArticleWithBlog[]> {
  const ids = [...new Set(articles.flatMap((row) => (row.blogAssetId ? [row.blogAssetId] : [])))];
  if (ids.length === 0) return articles.map((article) => ({ article, blog: null }));
  const blogs = await db
    .select({
      assetId: blogAssets.assetId,
      title: blogAssets.title,
      metaTitle: blogAssets.metaTitle,
      metaDescription: blogAssets.metaDescription,
      slug: blogAssets.slug,
      bodyMd: blogAssets.bodyMd,
      coverKey: creativeAssets.fileKey,
    })
    .from(blogAssets)
    .leftJoin(creativeAssets, eq(creativeAssets.id, blogAssets.coverAssetId))
    .where(inArray(blogAssets.assetId, ids));
  return articles.map((article) => ({ article, blog: blogs.find((blog) => blog.assetId === article.blogAssetId) ?? null }));
}

/**
 * Crea un artículo en el calendario SEO a partir de un blog listo de la marca.
 * Queda en `draft` hasta que el usuario lo aprueba.
 * @param db Base.
 * @param brandId Marca.
 * @param input Blog, fecha y keyword.
 * @throws AppError VALIDATION si el blog no existe, no está listo o es de otra marca.
 */
export async function createSeoArticle(db: Database, brandId: string, input: CreateSeoArticleInput): Promise<SeoArticleRow> {
  const [blog] = await db
    .select({ title: blogAssets.title })
    .from(blogAssets)
    .innerJoin(creativeAssets, eq(creativeAssets.id, blogAssets.assetId))
    .where(
      and(
        eq(blogAssets.assetId, input.blogAssetId),
        eq(creativeAssets.brandId, brandId),
        eq(creativeAssets.status, "ready"),
        isNull(creativeAssets.deletedAt),
      ),
    );
  if (!blog) throw new AppError("VALIDATION", "El blog no existe, no está listo o no es de esta marca.");
  const [article] = await db
    .insert(seoArticles)
    .values({
      brandId,
      blogAssetId: input.blogAssetId,
      topic: blog.title,
      keyword: input.keyword ?? null,
      status: "draft",
      scheduledAt: new Date(input.scheduledAt),
    })
    .returning();
  return article!;
}

/**
 * Artículos del calendario en un rango.
 * @param db Base.
 * @param brandId Marca.
 * @param from Inicio incluido.
 * @param to Fin excluido.
 */
export async function listArticlesInRange(db: Database, brandId: string, from: Date, to: Date): Promise<ArticleWithBlog[]> {
  const rows = await db
    .select()
    .from(seoArticles)
    .where(and(eq(seoArticles.brandId, brandId), gte(seoArticles.scheduledAt, from), lt(seoArticles.scheduledAt, to)))
    .orderBy(asc(seoArticles.scheduledAt));
  return withBlog(db, rows);
}

/**
 * Un artículo de la marca.
 * @throws AppError NOT_FOUND si no existe o es de otra marca.
 */
export async function getArticle(db: Database, brandId: string, articleId: string): Promise<ArticleWithBlog> {
  const [row] = await db.select().from(seoArticles).where(and(eq(seoArticles.id, articleId), eq(seoArticles.brandId, brandId)));
  if (!row) throw new AppError("NOT_FOUND", "Artículo no encontrado.");
  return (await withBlog(db, [row]))[0]!;
}

/**
 * Actualiza el estado si el artículo sigue en uno de los estados esperados.
 * @throws AppError CONFLICT si cambió entretanto.
 */
async function transition(
  db: Database,
  current: ArticleWithBlog,
  from: SeoArticleStatus[],
  set: Partial<typeof seoArticles.$inferInsert>,
  message: string,
): Promise<ArticleWithBlog> {
  const [updated] = await db
    .update(seoArticles)
    .set({ ...set, updatedAt: new Date() })
    .where(and(eq(seoArticles.id, current.article.id), inArray(seoArticles.status, from)))
    .returning();
  if (!updated) throw new AppError("CONFLICT", message);
  return { ...current, article: updated };
}

/**
 * Cambia la fecha (borrador o programado).
 * @throws AppError SCHEDULE_IN_PAST o CONFLICT.
 */
export function rescheduleArticle(db: Database, brandId: string, articleId: string, scheduledAt: string): Promise<ArticleWithBlog> {
  return updateArticle(db, brandId, articleId, { scheduledAt });
}

/**
 * Conexión del blog de la marca o error si no hay.
 * @throws AppError ACCOUNT_REQUIRED.
 */
async function requireConnection(db: Database, brandId: string): Promise<SeoConnectionRow> {
  const connection = await getSeoConnection(db, brandId);
  if (!connection) throw new AppError("ACCOUNT_REQUIRED", "Conecta tu blog antes de programar.", { provider: "seo" });
  return connection;
}

/**
 * Exige que la idea ya esté escrita.
 * @throws AppError VALIDATION si todavía no tiene blog.
 */
function requireBlog(current: ArticleWithBlog): void {
  if (!current.blog) throw new AppError("VALIDATION", "Escribe el artículo antes de programarlo.", { reason: "notWritten" });
}

/**
 * Aprueba y programa el artículo en su fecha.
 * @throws AppError VALIDATION si no está escrito; ACCOUNT_REQUIRED, SCHEDULE_IN_PAST o CONFLICT.
 */
export async function approveArticle(db: Database, brandId: string, articleId: string): Promise<ArticleWithBlog> {
  const current = await getArticle(db, brandId, articleId);
  requireBlog(current);
  await requireConnection(db, brandId);
  if (!current.article.scheduledAt || !isSchedulable(current.article.scheduledAt)) throw new AppError("SCHEDULE_IN_PAST", "Elige una fecha futura.");
  return transition(db, current, editable, { status: "scheduled", error: null }, "El artículo ya no se puede programar.");
}

/**
 * Publica cuanto antes: lo deja programado para ahora y el worker lo toma en
 * el siguiente minuto.
 * @throws AppError ACCOUNT_REQUIRED o CONFLICT.
 */
export async function publishArticleNow(db: Database, brandId: string, articleId: string, now = new Date()): Promise<ArticleWithBlog> {
  const current = await getArticle(db, brandId, articleId);
  requireBlog(current);
  await requireConnection(db, brandId);
  return transition(db, current, [...editable, "scheduled"], { status: "scheduled", scheduledAt: now, error: null }, "El artículo ya no se puede publicar.");
}

/**
 * Cancela la programación y lo devuelve a borrador.
 * @throws AppError CONFLICT si no estaba programado.
 */
export async function cancelArticle(db: Database, brandId: string, articleId: string): Promise<ArticleWithBlog> {
  const current = await getArticle(db, brandId, articleId);
  return transition(db, current, ["scheduled"], { status: "draft" }, "El artículo ya no está programado.");
}

/**
 * Marca como publicado un artículo que el usuario subió por su cuenta.
 * @param liveUrl URL pública, si la conoce.
 * @throws AppError VALIDATION si no está escrito; CONFLICT si ya se publica o publicó.
 */
export async function markArticlePublished(db: Database, brandId: string, articleId: string, liveUrl: string | null, now = new Date()): Promise<ArticleWithBlog> {
  const current = await getArticle(db, brandId, articleId);
  requireBlog(current);
  return transition(db, current, [...editable, "scheduled"], { status: "published", publishedAt: now, liveUrl, error: null }, "El artículo ya no se puede marcar como publicado.");
}

/** Estados en los que se edita la idea (tema, keyword y enfoque). */
const IDEA_STATUSES: SeoArticleStatus[] = ["idea"];

/**
 * Edita la fecha, los datos de la idea o el contenido del blog escrito.
 * @param input Cambios validados con `updateSeoArticleSchema`.
 * @throws AppError SCHEDULE_IN_PAST, VALIDATION (campos que no aplican al estado) o CONFLICT.
 */
export async function updateArticle(db: Database, brandId: string, articleId: string, input: UpdateSeoArticleInput): Promise<ArticleWithBlog> {
  if (input.scheduledAt && !isSchedulable(input.scheduledAt)) throw new AppError("SCHEDULE_IN_PAST", "Elige una fecha futura.");
  let current = await getArticle(db, brandId, articleId);
  const ideaChanges = { topic: input.topic, keyword: input.keyword, format: input.format };
  const blogChanges = Object.fromEntries(SEO_BLOG_FIELDS.flatMap((field) => (input[field] === undefined ? [] : [[field, input[field]]])));
  const editsIdea = Object.values(ideaChanges).some((value) => value !== undefined);
  if (editsIdea && !IDEA_STATUSES.includes(current.article.status)) throw new AppError("VALIDATION", "La idea ya se escribió; edita el artículo.");
  if (Object.keys(blogChanges).length > 0) {
    if (!current.blog || !editable.includes(current.article.status)) throw new AppError("VALIDATION", "El artículo no se puede editar en este estado.");
    await db.update(blogAssets).set(blogChanges).where(eq(blogAssets.assetId, current.blog.assetId));
    current = { ...current, blog: { ...current.blog, ...blogChanges } };
  }
  const set = { ...ideaChanges, ...(input.scheduledAt ? { scheduledAt: new Date(input.scheduledAt) } : {}) };
  if (!editsIdea && !input.scheduledAt) return current;
  return transition(db, current, [...editable, "scheduled"], set, "El artículo ya no se puede editar.");
}

/**
 * Pasa una idea a `writing` para que la IA la redacte. Es atómico: si dos
 * pedidos llegan juntos, solo uno escribe.
 * @throws AppError CONFLICT si ya se está escribiendo o no es una idea.
 */
export async function startArticleWriting(db: Database, brandId: string, articleId: string): Promise<ArticleWithBlog> {
  const current = await getArticle(db, brandId, articleId);
  if (current.article.status === "writing") throw new AppError("CONFLICT", "El artículo ya se está escribiendo.", { reason: "writing" });
  return transition(db, current, IDEA_STATUSES, { status: "writing", error: null }, "Solo las ideas se pueden escribir.");
}

/**
 * Asocia el blog escrito y deja el artículo por revisar (`draft`).
 * @param blogAssetId Blog listo.
 */
export async function finishArticleWriting(db: Database, articleId: string, blogAssetId: string): Promise<void> {
  await db
    .update(seoArticles)
    .set({ status: "draft", blogAssetId, error: null, updatedAt: new Date() })
    .where(and(eq(seoArticles.id, articleId), eq(seoArticles.status, "writing")));
}

/**
 * Devuelve el artículo a idea con el error, para reintentar.
 * @param error Causa visible.
 */
export async function failArticleWriting(db: Database, articleId: string, error: string): Promise<void> {
  await db
    .update(seoArticles)
    .set({ status: "idea", error: error.slice(0, 500), updatedAt: new Date() })
    .where(and(eq(seoArticles.id, articleId), eq(seoArticles.status, "writing")));
}

/** Hora local en la que se proponen los artículos del plan. */
const PLAN_PUBLISH_CRON = "0 10 * * *";
const DAYS_PER_WEEK = 7;

/**
 * Fechas repartidas en las próximas semanas, a las 10:00 de la marca.
 * @param timeZone Zona de la marca.
 * @param postsPerWeek Artículos por semana.
 * @param now Momento actual.
 * @returns `postsPerWeek × SEO_PLAN_WEEKS` fechas en orden.
 */
export function seoPlanSlots(timeZone: string, postsPerWeek: number, now = new Date()): Date[] {
  const days: Date[] = [];
  for (let day = 0, after = now; day < DAYS_PER_WEEK * SEO_PLAN_WEEKS; day++) {
    after = nextCronRun(PLAN_PUBLISH_CRON, timeZone, after);
    days.push(after);
  }
  const count = postsPerWeek * SEO_PLAN_WEEKS;
  return Array.from({ length: count }, (_, i) => days[Math.floor((i * days.length) / count)]!);
}

/**
 * Guarda la frecuencia del plan y agrega las ideas al calendario.
 * @param ideas Tema, keyword y enfoque, en el orden de `slots`.
 * @param slots Fechas de `seoPlanSlots`.
 * @returns Ideas creadas.
 */
export async function savePlanIdeas(
  db: Database,
  brandId: string,
  postsPerWeek: number,
  ideas: { topic: string; keyword: string; format: string }[],
  slots: Date[],
): Promise<SeoArticleRow[]> {
  return db.transaction(async (tx) => {
    await tx
      .insert(seoPlans)
      .values({ brandId, postsPerWeek })
      .onConflictDoUpdate({ target: seoPlans.brandId, set: { postsPerWeek, updatedAt: new Date() } });
    if (ideas.length === 0) return [];
    return tx
      .insert(seoArticles)
      .values(ideas.slice(0, slots.length).map((idea, i) => ({ brandId, topic: idea.topic, keyword: idea.keyword || null, format: idea.format, status: "idea" as const, scheduledAt: slots[i]! })))
      .returning();
  });
}

/**
 * Plan SEO de la marca y temas que ya tiene en el calendario.
 * @returns `null` si nunca lo configuró.
 */
export async function getSeoPlan(db: Database, brandId: string): Promise<{ postsPerWeek: number; topics: string[] } | null> {
  const [plan] = await db.select().from(seoPlans).where(eq(seoPlans.brandId, brandId));
  if (!plan) return null;
  const rows = await db.select({ topic: seoArticles.topic }).from(seoArticles).where(eq(seoArticles.brandId, brandId)).orderBy(desc(seoArticles.createdAt)).limit(40);
  return { postsPerWeek: plan.postsPerWeek, topics: rows.map((row) => row.topic) };
}

/**
 * Borra un artículo que no se está publicando (el blog sigue en la Library).
 * @throws AppError NOT_FOUND o CONFLICT.
 */
export async function deleteArticle(db: Database, brandId: string, articleId: string): Promise<void> {
  await getArticle(db, brandId, articleId);
  const deleted = await db
    .delete(seoArticles)
    .where(and(eq(seoArticles.id, articleId), sql`${seoArticles.status} <> 'publishing'`))
    .returning({ id: seoArticles.id });
  if (deleted.length === 0) throw new AppError("CONFLICT", "El artículo se está publicando.");
}

/**
 * Toma artículos vencidos y los marca `publishing` (SKIP LOCKED evita que dos
 * workers publiquen el mismo).
 * @param db Base.
 * @param now Momento actual.
 * @param limit Máximo por tick.
 */
export async function claimDueArticles(db: Database, now: Date, limit: number): Promise<SeoArticleRow[]> {
  const due = db
    .select({ id: seoArticles.id })
    .from(seoArticles)
    .where(and(eq(seoArticles.status, "scheduled"), lt(seoArticles.scheduledAt, now)))
    .orderBy(asc(seoArticles.scheduledAt))
    .limit(limit)
    .for("update", { skipLocked: true });
  return db.update(seoArticles).set({ status: "publishing", updatedAt: now }).where(inArray(seoArticles.id, due)).returning();
}

/** Guarda la publicación exitosa y su URL (también en el blog de la Library). */
export async function recordArticlePublished(db: Database, articleId: string, liveUrl: string | null): Promise<void> {
  const now = new Date();
  const [article] = await db
    .update(seoArticles)
    .set({ status: "published", liveUrl, publishedAt: now, error: null, updatedAt: now })
    .where(eq(seoArticles.id, articleId))
    .returning({ blogAssetId: seoArticles.blogAssetId, ...ARTICLE_NOTICE_FIELDS });
  if (!article) return;
  if (liveUrl && article.blogAssetId) await db.update(blogAssets).set({ liveUrl, updatedAt: now }).where(eq(blogAssets.assetId, article.blogAssetId));
  await notifyBrands(db, [articleNotice("article_published")(article)]);
}

/** Marca el artículo como fallido con el motivo. */
export async function failArticle(db: Database, articleId: string, error: string): Promise<void> {
  const rows = await db
    .update(seoArticles)
    .set({ status: "failed", error, updatedAt: new Date() })
    .where(eq(seoArticles.id, articleId))
    .returning(ARTICLE_NOTICE_FIELDS);
  await notifyBrands(db, rows.map(articleNotice("article_failed")));
}

const ARTICLE_NOTICE_FIELDS = { id: seoArticles.id, brandId: seoArticles.brandId, keyword: seoArticles.keyword };

/**
 * Arma la notificación de un artículo con su palabra clave como etiqueta.
 * @param kind Publicado o fallido.
 */
function articleNotice(kind: "article_published" | "article_failed") {
  return (article: { id: string; brandId: string; keyword: string | null }): BrandNotice => ({
    brandId: article.brandId,
    kind,
    entityId: article.id,
    label: article.keyword,
  });
}

/**
 * Artículos que quedaron en `publishing` demasiado tiempo pasan a `failed`
 * (no se reintentan solos para no duplicar entradas en el blog).
 * @returns Cantidad afectada.
 */
export async function failStuckArticles(db: Database, now: Date): Promise<number> {
  const stuck = await db
    .update(seoArticles)
    .set({ status: "failed", error: "La publicación se interrumpió. Revisa tu blog antes de reintentar.", updatedAt: now })
    .where(and(eq(seoArticles.status, "publishing"), lt(seoArticles.updatedAt, new Date(now.getTime() - STUCK_PUBLISHING_MS))))
    .returning(ARTICLE_NOTICE_FIELDS);
  await notifyBrands(db, stuck.map(articleNotice("article_failed")));
  return stuck.length;
}

/** Conexión del blog de la marca, si hay. */
export async function getSeoConnection(db: Database, brandId: string): Promise<SeoConnectionRow | null> {
  const [row] = await db.select().from(seoConnections).where(eq(seoConnections.brandId, brandId));
  return row ?? null;
}

/**
 * Crea o reemplaza la conexión del blog (una por marca).
 * @param db Base.
 * @param brandId Marca.
 * @param value Proveedor, configuración pública y secreto cifrado.
 */
export async function saveSeoConnection(
  db: Database,
  brandId: string,
  value: { provider: SeoProvider; config: Record<string, unknown>; secretEnc: string | null; canAutoPublish: boolean },
): Promise<SeoConnectionRow> {
  const [row] = await db
    .insert(seoConnections)
    .values({ brandId, ...value })
    .onConflictDoUpdate({ target: seoConnections.brandId, set: { ...value, updatedAt: new Date() } })
    .returning();
  return row!;
}

/** Quita la conexión del blog. */
export async function removeSeoConnection(db: Database, brandId: string): Promise<void> {
  await db.delete(seoConnections).where(eq(seoConnections.brandId, brandId));
}

/**
 * Guarda el último error de la conexión (por ejemplo, credenciales revocadas).
 * @param db Base.
 * @param brandId Marca.
 * @param error Mensaje, o `null` para limpiarlo.
 */
export async function setSeoConnectionError(db: Database, brandId: string, error: string | null): Promise<void> {
  await db
    .update(seoConnections)
    .set({ config: sql`${seoConnections.config} || ${JSON.stringify({ lastError: error })}::jsonb`, updatedAt: new Date() })
    .where(eq(seoConnections.brandId, brandId));
}

/**
 * Elige el blog de Shopify de una conexión hecha por OAuth y limpia el error.
 * @param db Base.
 * @param brandId Marca.
 * @param blogId Blog elegido (gid o id numérico).
 */
export async function setShopifyBlog(db: Database, brandId: string, blogId: string): Promise<void> {
  await db
    .update(seoConnections)
    .set({ config: sql`${seoConnections.config} || ${JSON.stringify({ blogId, lastError: null })}::jsonb`, updatedAt: new Date() })
    .where(and(eq(seoConnections.brandId, brandId), eq(seoConnections.provider, "shopify")));
}

/**
 * Artículos publicados de una conexión `custom`, para que el sitio del cliente
 * los lea con su clave.
 * @param db Base.
 * @param publishKey Clave de la conexión.
 * @param limit Máximo de artículos.
 * @returns `null` si la clave no corresponde a ninguna conexión.
 */
export async function publishedArticlesByKey(db: Database, publishKey: string, limit: number): Promise<ArticleWithBlog[] | null> {
  const [connection] = await db
    .select({ brandId: seoConnections.brandId })
    .from(seoConnections)
    .where(and(eq(seoConnections.provider, "custom"), sql`${seoConnections.config}->>'publishKey' = ${publishKey}`));
  if (!connection) return null;
  const rows = await db
    .select()
    .from(seoArticles)
    .where(and(eq(seoArticles.brandId, connection.brandId), eq(seoArticles.status, "published")))
    .orderBy(sql`${seoArticles.publishedAt} desc`)
    .limit(limit);
  return withBlog(db, rows);
}
