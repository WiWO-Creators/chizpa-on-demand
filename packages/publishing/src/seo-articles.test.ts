/**
 * Ciclo de vida de los artículos SEO contra Postgres real. Se omite sin `TEST_DATABASE_URL`.
 */
import { createDb, schema, type Database } from "@chizpa/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  approveArticle,
  cancelArticle,
  claimDueArticles,
  createSeoArticle,
  deleteArticle,
  failStuckArticles,
  getSeoConnection,
  listArticlesInRange,
  publishArticleNow,
  publishedArticlesByKey,
  recordArticlePublished,
  removeSeoConnection,
  rescheduleArticle,
  saveSeoConnection,
  setSeoConnectionError,
} from "./seo-articles";
import { STUCK_PUBLISHING_MS } from "./social-posts";

const dbUrl = process.env.TEST_DATABASE_URL;
const HOUR = 3_600_000;

describe.skipIf(!dbUrl)("artículos SEO", () => {
  let db: Database;
  let brandId: string;
  let blogAssetId: string;
  const teamId = crypto.randomUUID();
  const publishKey = crypto.randomUUID();
  const inHours = (hours: number) => new Date(Date.now() + hours * HOUR).toISOString();

  beforeAll(async () => {
    db = createDb(dbUrl, { max: 5 });
    await db.insert(schema.organization).values({ id: teamId, name: "Seo", slug: `seo-${teamId}` });
    const [brand] = await db.insert(schema.brands).values({ teamId, name: "Seo" }).returning({ id: schema.brands.id });
    brandId = brand!.id;
    const [asset] = await db
      .insert(schema.creativeAssets)
      .values({ brandId, teamId, assetType: "blog", status: "ready" })
      .returning({ id: schema.creativeAssets.id });
    blogAssetId = asset!.id;
    await db.insert(schema.blogAssets).values({ assetId: blogAssetId, title: "Café de especialidad", slug: "cafe", bodyMd: "# Café" });
  });

  afterAll(async () => {
    await db.delete(schema.organization).where(eq(schema.organization.id, teamId));
    await db.$client.end();
  });

  it("crea en borrador, pide conexión al aprobar y programa al conectarla", async () => {
    const article = await createSeoArticle(db, brandId, { blogAssetId, scheduledAt: inHours(2) });
    expect(article).toMatchObject({ status: "draft", topic: "Café de especialidad" });
    await expect(approveArticle(db, brandId, article.id)).rejects.toMatchObject({ code: "ACCOUNT_REQUIRED" });

    await saveSeoConnection(db, brandId, { provider: "custom", config: { blogPageUrl: "https://example.com/blog", publishKey }, secretEnc: null, canAutoPublish: true });
    const approved = await approveArticle(db, brandId, article.id);
    expect(approved.article.status).toBe("scheduled");
    expect(approved.blog?.slug).toBe("cafe");

    const moved = await rescheduleArticle(db, brandId, article.id, inHours(3));
    expect(moved.article.status).toBe("scheduled");
    await expect(rescheduleArticle(db, brandId, article.id, inHours(-1))).rejects.toMatchObject({ code: "SCHEDULE_IN_PAST" });
    expect((await cancelArticle(db, brandId, article.id)).article.status).toBe("draft");
    await expect(cancelArticle(db, brandId, article.id)).rejects.toMatchObject({ code: "CONFLICT" });

    const range = await listArticlesInRange(db, brandId, new Date(), new Date(Date.now() + 5 * HOUR));
    expect(range.map((row) => row.article.id)).toContain(article.id);
    await deleteArticle(db, brandId, article.id);
  });

  it("rechaza blogs de otra marca", async () => {
    await expect(createSeoArticle(db, crypto.randomUUID(), { blogAssetId, scheduledAt: inHours(2) })).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("publica ahora, reclama una sola vez y expone lo publicado por clave", async () => {
    const article = await createSeoArticle(db, brandId, { blogAssetId, scheduledAt: inHours(5) });
    await publishArticleNow(db, brandId, article.id, new Date(Date.now() - 1_000));
    const claimed = await claimDueArticles(db, new Date(), 10);
    expect(claimed.map((row) => row.id)).toContain(article.id);
    expect(await claimDueArticles(db, new Date(), 10)).toHaveLength(0);
    await expect(deleteArticle(db, brandId, article.id)).rejects.toMatchObject({ code: "CONFLICT" });

    await recordArticlePublished(db, article.id, "https://example.com/blog/cafe");
    const published = await publishedArticlesByKey(db, publishKey, 10);
    expect(published?.[0]?.article.liveUrl).toBe("https://example.com/blog/cafe");
    expect(await publishedArticlesByKey(db, "otra-clave", 10)).toBeNull();
  });

  it("falla los artículos colgados en publicación", async () => {
    const article = await createSeoArticle(db, brandId, { blogAssetId, scheduledAt: inHours(1) });
    await db
      .update(schema.seoArticles)
      .set({ status: "publishing", updatedAt: new Date(Date.now() - STUCK_PUBLISHING_MS - 1_000) })
      .where(eq(schema.seoArticles.id, article.id));
    expect(await failStuckArticles(db, new Date())).toBeGreaterThanOrEqual(1);
  });

  it("guarda errores de la conexión y la quita", async () => {
    await setSeoConnectionError(db, brandId, "Credenciales revocadas");
    expect((await getSeoConnection(db, brandId))?.config).toMatchObject({ lastError: "Credenciales revocadas", publishKey });
    await removeSeoConnection(db, brandId);
    expect(await getSeoConnection(db, brandId)).toBeNull();
  });
});
