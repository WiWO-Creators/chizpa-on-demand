/**
 * Publicación de posts vencidos contra Postgres real con proveedores falsos.
 * Se omite sin `TEST_DATABASE_URL`.
 */
import { aiConfig } from "@chizpa/ai";
import { createDb, schema, type Database } from "@chizpa/db";
import { createFakeAdLibrary, createFakeAdsProvider, createFakeSocialProvider, SocialProviderError, type SocialProvider } from "@chizpa/integrations";
import { approvePost, createSocialPost, setAccountDestination, upsertSocialAccount } from "@chizpa/publishing";
import { createSafeFetcher } from "@chizpa/scrape";
import type { Storage } from "@chizpa/storage";
import { eq } from "drizzle-orm";
import type { Redis } from "ioredis";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { WorkerDeps } from "../deps";
import { processPublishing } from "./publishing";

const dbUrl = process.env.TEST_DATABASE_URL;
const HOUR = 3_600_000;

describe.skipIf(!dbUrl)("publicación social", () => {
  let db: Database;
  let deps: WorkerDeps;
  let brandId: string;
  let assetId: string;
  const teamId = crypto.randomUUID();

  /** Post aprobado para dentro de una hora. */
  async function scheduledPost(caption: string, platform: "instagram" | "pinterest" = "instagram"): Promise<string> {
    const post = await createSocialPost(db, brandId, {
      platform,
      postType: "feed",
      caption,
      scheduledAt: new Date(Date.now() + HOUR).toISOString(),
      assetIds: [assetId],
    });
    await approvePost(db, brandId, post.id);
    return post.id;
  }

  const postRow = async (id: string) => (await db.select().from(schema.socialPosts).where(eq(schema.socialPosts.id, id)))[0]!;

  beforeAll(async () => {
    db = createDb(dbUrl, { max: 5 });
    await db.insert(schema.organization).values({ id: teamId, name: "Pub", slug: `pub-${teamId}` });
    const [brand] = await db.insert(schema.brands).values({ teamId, name: "Pub" }).returning({ id: schema.brands.id });
    brandId = brand!.id;
    const [asset] = await db
      .insert(schema.creativeAssets)
      .values({ brandId, teamId, assetType: "image", status: "ready", fileKey: "brands/x/a.png" })
      .returning({ id: schema.creativeAssets.id });
    assetId = asset!.id;
    await upsertSocialAccount(db, brandId, { id: "ext-ig-pub", platform: "instagram", username: "pub", displayName: null, avatarUrl: null, active: true });
    deps = {
      db,
      publisher: {} as Redis,
      storage: { url: async (key: string) => `https://cdn.test/${key}` } as unknown as Storage,
      ai: aiConfig({ AI_PROVIDER: "fake" }),
      fetcher: createSafeFetcher(),
      social: createFakeSocialProvider(),
      ads: createFakeAdsProvider(),
      adLibrary: createFakeAdLibrary(),
      blog: { credentialsKey: null, publish: async () => ({ liveUrl: null }) },
      log: pino({ level: "silent" }),
    };
  });

  afterAll(async () => {
    await deps.fetcher.close();
    await db.delete(schema.organization).where(eq(schema.organization.id, teamId));
    await db.$client.end();
  });

  it("publica solo los vencidos, con la URL de cada asset", async () => {
    const id = await scheduledPost("Listo");
    const publish = vi.spyOn(deps.social, "publish");
    await processPublishing(deps, { task: "social" }, new Date());
    expect((await postRow(id)).status).toBe("scheduled");

    await processPublishing(deps, { task: "social" }, new Date(Date.now() + 2 * HOUR));
    expect(await postRow(id)).toMatchObject({ status: "published", externalUrl: "https://example.com/instagram/demo" });
    expect(publish).toHaveBeenCalledWith(
      expect.objectContaining({ accountId: "ext-ig-pub", caption: "Listo", media: [{ type: "image", url: "https://cdn.test/brands/x/a.png" }] }),
    );
    publish.mockRestore();
  });

  it("Pinterest sin tablero falla con un aviso y con tablero publica", async () => {
    const account = await upsertSocialAccount(db, brandId, { id: "ext-pin-pub", platform: "pinterest", username: "pin", displayName: null, avatarUrl: null, active: true });
    const blocked = await scheduledPost("Sin tablero", "pinterest");
    await processPublishing(deps, { task: "social" }, new Date(Date.now() + 2 * HOUR));
    expect(await postRow(blocked)).toMatchObject({ status: "failed", error: expect.stringMatching(/tablero de Pinterest/) });

    await setAccountDestination(db, account.id, { id: "fake-board-1", name: "Inspiración", detail: null });
    // Reconectar conserva el tablero elegido.
    await upsertSocialAccount(db, brandId, { id: "ext-pin-pub", platform: "pinterest", username: "pin2", displayName: null, avatarUrl: null, active: true });
    const ready = await scheduledPost("Con tablero", "pinterest");
    await processPublishing(deps, { task: "social" }, new Date(Date.now() + 2 * HOUR));
    expect((await postRow(ready)).status).toBe("published");
  });

  it("un token revocado deja el post fallido y la cuenta vencida", async () => {
    const id = await scheduledPost("Sin acceso");
    const failing: SocialProvider = { ...createFakeSocialProvider(), publish: async () => Promise.reject(new SocialProviderError("token", 401)) };
    await processPublishing({ ...deps, social: failing }, { task: "social" }, new Date(Date.now() + 2 * HOUR));
    const row = await postRow(id);
    expect(row.status).toBe("failed");
    expect(row.error).toMatch(/Reconéctala/);
    const [account] = await db.select().from(schema.integrationAccounts).where(eq(schema.integrationAccounts.externalAccountId, "ext-ig-pub"));
    expect(account?.status).toBe("expired");
  });
});
