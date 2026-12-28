/**
 * Lectura de anuncios de la competencia contra Postgres real con la biblioteca
 * falsa. Se omite sin `TEST_DATABASE_URL`.
 */
import { aiConfig } from "@chizpa/ai";
import { createDb, schema, type Database } from "@chizpa/db";
import { type AdLibraryProvider, createFakeAdLibrary, createFakeAdsProvider, createFakeSocialProvider } from "@chizpa/integrations";
import { saveAdvertisers } from "@chizpa/publishing";
import { createSafeFetcher } from "@chizpa/scrape";
import type { Storage } from "@chizpa/storage";
import { eq } from "drizzle-orm";
import type { Redis } from "ioredis";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { WorkerDeps } from "../deps";
import { processAds } from "./ads";

const dbUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(!dbUrl)("anuncios de la competencia en el worker", () => {
  let db: Database;
  let deps: WorkerDeps;
  let brandId: string;
  const teamId = crypto.randomUUID();
  const library = createFakeAdLibrary();
  const stored = new Map<string, string>();
  const removed: string[] = [];

  beforeAll(async () => {
    db = createDb(dbUrl, { max: 5 });
    await db.insert(schema.organization).values({ id: teamId, name: "Comp", slug: `comp-w-${teamId}` });
    const [brand] = await db.insert(schema.brands).values({ teamId, name: "Comp" }).returning({ id: schema.brands.id });
    brandId = brand!.id;
    deps = {
      db,
      publisher: {} as Redis,
      storage: {
        put: async (key: string, _body: Uint8Array, mime: string) => void stored.set(key, mime),
        remove: async (keys: string[]) => void removed.push(...keys),
      } as unknown as Storage,
      ai: aiConfig({ AI_PROVIDER: "fake" }),
      fetcher: createSafeFetcher(),
      social: createFakeSocialProvider(),
      ads: createFakeAdsProvider(),
      adLibrary: library,
      blog: { credentialsKey: null, publish: async () => ({ liveUrl: null }) },
      log: pino({ level: "silent" }),
    };
  });

  afterAll(async () => {
    await db.delete(schema.organization).where(eq(schema.organization.id, teamId));
    await deps.fetcher.close();
    await db.$client.end();
  });

  /** Sigue al primer anunciante de una búsqueda y devuelve el competidor. */
  async function follow(query: string) {
    const [advertiser] = await library.searchAdvertisers(query);
    const [competitor] = await saveAdvertisers(db, brandId, [advertiser!]);
    return competitor!;
  }

  it("guarda los anuncios con vista previa y cierra la lectura", async () => {
    const competitor = await follow("Café Norte");
    await processAds(deps, { kind: "competitors", brandId, competitorId: competitor.id });
    const ads = await db.select().from(schema.competitorAds).where(eq(schema.competitorAds.competitorId, competitor.id));
    expect(ads.length).toBeGreaterThanOrEqual(3);
    expect(ads.every((ad) => ad.previewKey && stored.get(ad.previewKey) === "image/png")).toBe(true);
    expect(ads[0]!.previewKey!.startsWith(`brands/${brandId}/competitors/${competitor.id}/`)).toBe(true);
    const [row] = await db.select().from(schema.brandCompetitors).where(eq(schema.brandCompetitors.id, competitor.id));
    expect(row).toMatchObject({ adsScrapeStatus: "done", adsScrapeError: null });
    expect(row!.adsScrapedAt).not.toBeNull();

    // Una nueva lectura sin anuncios borra los viejos y sus vistas previas.
    const empty: AdLibraryProvider = { ...library, activeAds: async () => [] };
    await processAds({ ...deps, adLibrary: empty }, { kind: "competitors", brandId, competitorId: competitor.id });
    expect(await db.$count(schema.competitorAds, eq(schema.competitorAds.competitorId, competitor.id))).toBe(0);
    expect(removed).toEqual(expect.arrayContaining(ads.map((ad) => ad.previewKey)));
  });

  it("si la biblioteca falla, marca el error y conserva los anuncios", async () => {
    const competitor = await follow("Panadería Sur");
    await processAds(deps, { kind: "competitors", brandId, competitorId: competitor.id });
    const before = await db.$count(schema.competitorAds, eq(schema.competitorAds.competitorId, competitor.id));
    const failing: AdLibraryProvider = { ...library, activeAds: async () => Promise.reject(new Error("caído")) };
    await processAds({ ...deps, adLibrary: failing }, { kind: "competitors", brandId, competitorId: competitor.id });
    const [row] = await db.select().from(schema.brandCompetitors).where(eq(schema.brandCompetitors.id, competitor.id));
    expect(row?.adsScrapeStatus).toBe("failed");
    expect(row?.adsScrapeError).toBeTruthy();
    expect(await db.$count(schema.competitorAds, eq(schema.competitorAds.competitorId, competitor.id))).toBe(before);
  });

  it("la sincronización diaria relee solo los competidores vencidos", async () => {
    const fresh = await follow("Librería Centro");
    await processAds(deps, { kind: "competitors", brandId, competitorId: fresh.id });
    const stale = await follow("Florería Este");
    await processAds(deps, { kind: "competitors", brandId, competitorId: stale.id });
    await db.update(schema.brandCompetitors).set({ adsScrapedAt: new Date(Date.now() - 2 * 86_400_000) }).where(eq(schema.brandCompetitors.id, stale.id));
    const [freshBefore] = await db.select().from(schema.brandCompetitors).where(eq(schema.brandCompetitors.id, fresh.id));
    await processAds(deps, { kind: "competitors-sync" });
    const [staleAfter] = await db.select().from(schema.brandCompetitors).where(eq(schema.brandCompetitors.id, stale.id));
    const [freshAfter] = await db.select().from(schema.brandCompetitors).where(eq(schema.brandCompetitors.id, fresh.id));
    expect(staleAfter!.adsScrapedAt!.getTime()).toBeGreaterThan(Date.now() - 60_000);
    expect(freshAfter!.adsScrapedAt!.getTime()).toBe(freshBefore!.adsScrapedAt!.getTime());
  });
});
