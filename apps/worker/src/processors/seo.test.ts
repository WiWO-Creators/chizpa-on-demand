/**
 * Publicación de artículos SEO vencidos contra Postgres real con un blog falso.
 * Se omite sin `TEST_DATABASE_URL`.
 */
import { aiConfig } from "@chizpa/ai";
import { createDb, schema, type Database } from "@chizpa/db";
import { BlogPublishError, createFakeAdLibrary, createFakeAdsProvider, createFakeSocialProvider } from "@chizpa/integrations";
import { approveArticle, createSeoArticle, getSeoConnection, saveSeoConnection, sealSeoConnection, sealSeoOAuthConnection } from "@chizpa/publishing";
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
const KEY = Buffer.alloc(32, 3).toString("base64");

describe.skipIf(!dbUrl)("publicación SEO", () => {
  let db: Database;
  let deps: WorkerDeps;
  let brandId: string;
  let blogAssetId: string;
  const teamId = crypto.randomUUID();
  const later = () => new Date(Date.now() + 2 * HOUR);

  /** Artículo aprobado para dentro de una hora. */
  async function scheduledArticle(): Promise<string> {
    const article = await createSeoArticle(db, brandId, { blogAssetId, scheduledAt: new Date(Date.now() + HOUR).toISOString() });
    await approveArticle(db, brandId, article.id);
    return article.id;
  }

  const articleRow = async (id: string) => (await db.select().from(schema.seoArticles).where(eq(schema.seoArticles.id, id)))[0]!;

  beforeAll(async () => {
    db = createDb(dbUrl, { max: 5 });
    await db.insert(schema.organization).values({ id: teamId, name: "SeoPub", slug: `seopub-${teamId}` });
    const [brand] = await db.insert(schema.brands).values({ teamId, name: "SeoPub" }).returning({ id: schema.brands.id });
    brandId = brand!.id;
    const [blog, cover] = await db
      .insert(schema.creativeAssets)
      .values([
        { brandId, teamId, assetType: "blog", status: "ready" },
        { brandId, teamId, assetType: "image", status: "ready", fileKey: "brands/x/cover.png" },
      ])
      .returning({ id: schema.creativeAssets.id });
    blogAssetId = blog!.id;
    await db.insert(schema.blogAssets).values({ assetId: blogAssetId, title: "Guía del café", slug: null, bodyMd: "# Café", coverAssetId: cover!.id });
    const { sealed } = sealSeoConnection({ provider: "webhook", url: "https://hooks.example.com/x", secret: "s".repeat(20) }, KEY, null);
    await saveSeoConnection(db, brandId, sealed);
    deps = {
      db,
      publisher: {} as Redis,
      storage: { url: async (key: string) => `https://cdn.test/${key}` } as unknown as Storage,
      ai: aiConfig({ AI_PROVIDER: "fake" }),
      fetcher: createSafeFetcher(),
      social: createFakeSocialProvider(),
      ads: createFakeAdsProvider(),
      adLibrary: createFakeAdLibrary(),
      blog: { credentialsKey: KEY, publish: async () => ({ liveUrl: "https://blog.example.com/guia-del-cafe" }) },
      log: pino({ level: "silent" }),
    };
  });

  afterAll(async () => {
    await deps.fetcher.close();
    await db.delete(schema.organization).where(eq(schema.organization.id, teamId));
    await db.$client.end();
  });

  it("publica los vencidos con el destino descifrado y guarda la URL", async () => {
    const id = await scheduledArticle();
    const publish = vi.spyOn(deps.blog, "publish");
    await processPublishing(deps, { task: "seo" }, new Date());
    expect((await articleRow(id)).status).toBe("scheduled");

    await processPublishing(deps, { task: "seo" }, later());
    expect(await articleRow(id)).toMatchObject({ status: "published", liveUrl: "https://blog.example.com/guia-del-cafe" });
    expect(publish).toHaveBeenCalledWith(
      expect.objectContaining({ provider: "webhook", secret: "s".repeat(20) }),
      expect.objectContaining({ slug: "guia-del-cafe", coverUrl: "https://cdn.test/brands/x/cover.png" }),
    );
    const [blog] = await db.select().from(schema.blogAssets).where(eq(schema.blogAssets.assetId, blogAssetId));
    expect(blog?.liveUrl).toBe("https://blog.example.com/guia-del-cafe");
    publish.mockRestore();
  });

  it("credenciales rechazadas dejan el artículo fallido y el aviso en la conexión", async () => {
    const id = await scheduledArticle();
    const failing = { ...deps.blog, publish: async () => Promise.reject(new BlogPublishError("401", true)) };
    await processPublishing({ ...deps, blog: failing }, { task: "seo" }, later());
    expect((await articleRow(id)).error).toMatch(/Reconéctalo/);
    expect((await getSeoConnection(db, brandId))?.config.lastError).toMatch(/credenciales/);
  });

  it("Shopify por OAuth sin blog elegido no publica y pide elegirlo", async () => {
    const grant = { platform: "shopify" as const, shopDomain: "demo.myshopify.com", accessToken: "tok-shopify" };
    await saveSeoConnection(db, brandId, sealSeoOAuthConnection(grant, KEY));
    const id = await scheduledArticle();
    const publish = vi.spyOn(deps.blog, "publish");
    await processPublishing(deps, { task: "seo" }, later());
    expect((await articleRow(id)).error).toMatch(/Elige el blog de Shopify/);
    expect(publish).not.toHaveBeenCalled();
    publish.mockRestore();
  });
});
