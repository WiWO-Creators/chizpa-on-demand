/**
 * Ciclo de vida de los posts contra Postgres real. Se omite sin `TEST_DATABASE_URL`.
 */
import { createDb, schema, type Database } from "@chizpa/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listSocialAccounts, upsertSocialAccount } from "./accounts";
import {
  applyPostWebhook,
  approvePost,
  cancelPost,
  claimDuePosts,
  claimWebhookEvent,
  createPostsFromLibrary,
  createSocialPost,
  deletePost,
  failStuckPosts,
  listPostsInRange,
  recordPublishResult,
  releaseWebhookEvent,
  STUCK_PUBLISHING_MS,
  updatePost,
} from "./social-posts";

const dbUrl = process.env.TEST_DATABASE_URL;
const HOUR = 3_600_000;

describe.skipIf(!dbUrl)("posts sociales", () => {
  let db: Database;
  let brandId: string;
  let assetId: string;
  const teamId = crypto.randomUUID();
  const inHours = (hours: number) => new Date(Date.now() + hours * HOUR).toISOString();

  beforeAll(async () => {
    db = createDb(dbUrl, { max: 5 });
    await db.insert(schema.organization).values({ id: teamId, name: "Social", slug: `social-${teamId}` });
    const [brand] = await db.insert(schema.brands).values({ teamId, name: "Social" }).returning({ id: schema.brands.id });
    brandId = brand!.id;
    const [asset] = await db
      .insert(schema.creativeAssets)
      .values({ brandId, teamId, assetType: "image", status: "ready", fileKey: "k.png" })
      .returning({ id: schema.creativeAssets.id });
    assetId = asset!.id;
  });

  afterAll(async () => {
    await db.delete(schema.organization).where(eq(schema.organization.id, teamId));
    await db.$client.end();
  });

  it("crea en revisión, pide cuenta al aprobar y programa al conectarla", async () => {
    const post = await createSocialPost(db, brandId, { platform: "instagram", postType: "feed", caption: "Hola", scheduledAt: inHours(2), assetIds: [assetId] });
    expect(post.status).toBe("needs_review");
    await expect(approvePost(db, brandId, post.id)).rejects.toMatchObject({ code: "ACCOUNT_REQUIRED" });

    await upsertSocialAccount(db, brandId, { id: "ext-ig", platform: "instagram", username: "cafe", displayName: null, avatarUrl: null, active: true });
    expect(await listSocialAccounts(db, brandId)).toHaveLength(1);
    const approved = await approvePost(db, brandId, post.id);
    expect(approved.post.status).toBe("scheduled");
    expect(approved.account?.externalAccountId).toBe("ext-ig");

    await expect(updatePost(db, brandId, post.id, { caption: "otro" })).rejects.toMatchObject({ code: "CONFLICT" });
    const moved = await updatePost(db, brandId, post.id, { scheduledAt: inHours(3) });
    expect(moved.post.status).toBe("scheduled");
    expect((await cancelPost(db, brandId, post.id)).post.status).toBe("needs_review");
    await expect(cancelPost(db, brandId, post.id)).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("valida assets ajenos y fechas pasadas", async () => {
    await expect(
      createSocialPost(db, brandId, { platform: "instagram", postType: "feed", caption: "", scheduledAt: inHours(1), assetIds: [crypto.randomUUID()] }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    const post = await createSocialPost(db, brandId, { platform: "instagram", postType: "feed", caption: "", scheduledAt: inHours(1), assetIds: [assetId] });
    await expect(updatePost(db, brandId, post.id, { scheduledAt: inHours(-1) })).rejects.toMatchObject({ code: "SCHEDULE_IN_PAST" });
    await deletePost(db, brandId, post.id);
  });

  it("publica desde la Library: un post en revisión por red con fecha propuesta", async () => {
    const [email, video] = await db
      .insert(schema.creativeAssets)
      .values([
        { brandId, teamId, assetType: "email", status: "ready" },
        { brandId, teamId, assetType: "video", status: "ready", fileKey: "v.mp4" },
      ])
      .returning({ id: schema.creativeAssets.id });
    const now = new Date("2030-01-01T10:20:00Z");
    const posts = await createPostsFromLibrary(db, brandId, { platforms: ["instagram", "linkedin"], postType: "carousel", assetIds: [assetId, video!.id], caption: "" }, now);
    expect(posts.map((post) => [post.platform, post.postType, post.status])).toEqual([
      ["instagram", "carousel", "needs_review"],
      ["linkedin", "carousel", "needs_review"],
    ]);
    expect(posts[0]!.scheduledAt?.toISOString()).toBe("2030-01-01T12:00:00.000Z");

    await expect(createPostsFromLibrary(db, brandId, { platforms: ["instagram"], postType: "feed", assetIds: [email!.id], caption: "" })).rejects.toMatchObject({
      code: "VALIDATION",
    });
    await expect(createPostsFromLibrary(db, brandId, { platforms: ["tiktok"], postType: "feed", assetIds: [assetId], caption: "" })).rejects.toMatchObject({
      code: "VALIDATION",
    });
    for (const post of posts) await deletePost(db, brandId, post.id);
  });

  it("el worker toma una sola vez los vencidos y aplica el webhook", async () => {
    const post = await createSocialPost(db, brandId, { platform: "instagram", postType: "feed", caption: "Ya", scheduledAt: inHours(1), assetIds: [assetId] });
    await approvePost(db, brandId, post.id);
    const later = new Date(Date.now() + 2 * HOUR);
    const [first, second] = await Promise.all([claimDuePosts(db, later, 10), claimDuePosts(db, later, 10)]);
    const claimed = [...first, ...second].filter((row) => row.id === post.id);
    expect(claimed).toHaveLength(1);
    await expect(deletePost(db, brandId, post.id)).rejects.toMatchObject({ code: "CONFLICT" });

    await recordPublishResult(db, post.id, { externalPostId: `z-${post.id}`, status: "publishing", url: null, error: null });
    const applied = await applyPostWebhook(db, { event: "post.published", post: { id: `z-${post.id}`, platforms: [{ status: "published", publishedUrl: "https://ig/p/1" }] } });
    expect(applied).toBe(true);
    const range = await listPostsInRange(db, brandId, new Date(Date.now() - HOUR), new Date(Date.now() + 4 * HOUR));
    const row = range.find((entry) => entry.post.id === post.id)!;
    expect(row.post).toMatchObject({ status: "published", externalUrl: "https://ig/p/1" });
    expect(row.media.map((media) => media.assetId)).toEqual([assetId]);
  });

  it("un evento de webhook solo se reclama una vez y se puede liberar", async () => {
    const eventId = `evt-${crypto.randomUUID()}`;
    expect(await claimWebhookEvent(db, eventId, "post.published")).toBe(true);
    expect(await claimWebhookEvent(db, eventId, "post.published")).toBe(false);
    await releaseWebhookEvent(db, eventId);
    expect(await claimWebhookEvent(db, eventId, "post.published")).toBe(true);
    await releaseWebhookEvent(db, eventId);
  });

  it("marca como fallidos los que quedaron publicándose sin respuesta", async () => {
    const post = await createSocialPost(db, brandId, { platform: "instagram", postType: "feed", caption: "", scheduledAt: inHours(1), assetIds: [assetId] });
    await db.update(schema.socialPosts).set({ status: "publishing", updatedAt: new Date(Date.now() - STUCK_PUBLISHING_MS - 1_000) }).where(eq(schema.socialPosts.id, post.id));
    expect(await failStuckPosts(db, new Date())).toBeGreaterThanOrEqual(1);
    const [row] = await db.select().from(schema.socialPosts).where(eq(schema.socialPosts.id, post.id));
    expect(row?.status).toBe("failed");
  });
});
