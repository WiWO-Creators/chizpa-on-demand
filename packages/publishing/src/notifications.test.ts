/**
 * Reparto de notificaciones a los miembros del equipo. Se omite sin `TEST_DATABASE_URL`.
 */
import { createDb, schema, type Database } from "@chizpa/db";
import { NOTIFICATION_LABEL_MAX } from "@chizpa/shared";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { expireSocialAccount, upsertSocialAccount } from "./accounts";
import { notifyBrands } from "./notifications";
import { applyPostWebhook, createSocialPost, failPost } from "./social-posts";

const dbUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(!dbUrl)("notificaciones", () => {
  let db: Database;
  let brandId: string;
  let assetId: string;
  const teamId = crypto.randomUUID();
  const userIds = [crypto.randomUUID(), crypto.randomUUID()];
  const scheduledAt = new Date(Date.now() + 3_600_000).toISOString();

  /** Notificaciones del equipo de prueba, más nuevas primero. */
  const teamNotifications = () => db.select().from(schema.notifications).where(eq(schema.notifications.teamId, teamId));

  beforeAll(async () => {
    db = createDb(dbUrl, { max: 5 });
    await db.insert(schema.organization).values({ id: teamId, name: "Avisos", slug: `avisos-${teamId}` });
    await db.insert(schema.user).values(userIds.map((id) => ({ id, name: "Miembro", email: `${id}@test.local` })));
    await db.insert(schema.member).values(userIds.map((userId) => ({ id: crypto.randomUUID(), organizationId: teamId, userId })));
    const [brand] = await db.insert(schema.brands).values({ teamId, name: "Avisos" }).returning({ id: schema.brands.id });
    brandId = brand!.id;
    const [asset] = await db
      .insert(schema.creativeAssets)
      .values({ brandId, teamId, assetType: "image", status: "ready", fileKey: "k.png" })
      .returning({ id: schema.creativeAssets.id });
    assetId = asset!.id;
  });

  afterAll(async () => {
    await db.delete(schema.organization).where(eq(schema.organization.id, teamId));
    await db.delete(schema.user).where(inArray(schema.user.id, userIds));
    await db.$client.end();
  });

  it("crea una por miembro con la etiqueta recortada", async () => {
    const caption = "x".repeat(200);
    const post = await createSocialPost(db, brandId, { platform: "instagram", postType: "feed", caption, scheduledAt, assetIds: [assetId] });
    await failPost(db, post.id, "rechazado");

    const rows = await teamNotifications();
    expect(rows.map((row) => row.userId).sort()).toEqual([...userIds].sort());
    expect(rows[0]).toMatchObject({ kind: "post_failed", seenAt: null });
    expect(rows[0]!.payload).toMatchObject({ brandId, entityId: post.id, provider: "instagram" });
    expect(String(rows[0]!.payload.label)).toHaveLength(NOTIFICATION_LABEL_MAX);
  });

  it("no repite avisos si el webhook o el vencimiento se repiten", async () => {
    await db.delete(schema.notifications).where(eq(schema.notifications.teamId, teamId));
    const post = await createSocialPost(db, brandId, { platform: "instagram", postType: "feed", caption: "Hola", scheduledAt, assetIds: [assetId] });
    await db.update(schema.socialPosts).set({ status: "publishing", externalPostId: `z-n-${post.id}` }).where(eq(schema.socialPosts.id, post.id));
    const event = { event: "post.published", post: { id: `z-n-${post.id}`, platforms: [{ status: "published" }] } };
    expect(await applyPostWebhook(db, event)).toBe(true);
    expect(await applyPostWebhook(db, event)).toBe(false);

    await upsertSocialAccount(db, brandId, { id: `ext-n-${teamId}`, platform: "instagram", username: "cafe", displayName: "Café", avatarUrl: null, active: true });
    await expireSocialAccount(db, `ext-n-${teamId}`);
    await expireSocialAccount(db, `ext-n-${teamId}`);

    const kinds = (await teamNotifications()).map((row) => row.kind).sort();
    expect(kinds).toEqual(["integration_expired", "integration_expired", "post_published", "post_published"]);
  });

  it("es de mejor esfuerzo: una marca inexistente no lanza", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await expect(notifyBrands(db, [{ brandId: "no-es-uuid", kind: "post_failed" }])).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});
