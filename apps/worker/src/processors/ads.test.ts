/**
 * Lanzamiento y sincronización de Meta Ads contra Postgres real con el
 * proveedor falso. Se omite sin `TEST_DATABASE_URL`.
 */
import { aiConfig } from "@chizpa/ai";
import { createDb, schema, type Database } from "@chizpa/db";
import { type AdsProvider, createFakeAdLibrary, createFakeAdsProvider, createFakeSocialProvider, SocialProviderError } from "@chizpa/integrations";
import { createAdDraft, getAdDraft, saveAdDraft, selectAdAccount, startAdLaunch, upsertAdsConnection } from "@chizpa/publishing";
import { adDraftStateSchema } from "@chizpa/shared";
import { createSafeFetcher } from "@chizpa/scrape";
import type { Storage } from "@chizpa/storage";
import { eq } from "drizzle-orm";
import type { Redis } from "ioredis";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { WorkerDeps } from "../deps";
import { dayInZone, processAds } from "./ads";

const dbUrl = process.env.TEST_DATABASE_URL;

describe("días por zona", () => {
  it("usa el día calendario de la cuenta", () => {
    const instant = new Date("2026-11-19T02:00:00Z");
    expect(dayInZone(instant, "America/Santiago")).toBe("2026-11-18");
    expect(dayInZone(instant, null)).toBe("2026-11-19");
  });
});

describe.skipIf(!dbUrl)("Meta Ads en el worker", () => {
  let db: Database;
  let deps: WorkerDeps;
  let brandId: string;
  let assetId: string;
  const teamId = crypto.randomUUID();
  const ads = createFakeAdsProvider();

  /** Borrador completo ya en `launching`. */
  async function launchingDraft(name: string): Promise<string> {
    const draft = await createAdDraft(db, brandId, null);
    const state = adDraftStateSchema.parse({
      name,
      creatives: [{ assetId, primaryText: "Texto", headline: "Titular", url: "https://example.com" }],
      dailyBudget: 5,
      countries: ["CL"],
    });
    await saveAdDraft(db, brandId, draft.id, { step: 4, state });
    await startAdLaunch(db, brandId, draft.id);
    return draft.id;
  }

  beforeAll(async () => {
    db = createDb(dbUrl, { max: 5 });
    await db.insert(schema.organization).values({ id: teamId, name: "Ads", slug: `ads-w-${teamId}` });
    const [brand] = await db.insert(schema.brands).values({ teamId, name: "Ads" }).returning({ id: schema.brands.id });
    brandId = brand!.id;
    const [asset] = await db
      .insert(schema.creativeAssets)
      .values({ brandId, teamId, assetType: "image", status: "ready", fileKey: "brands/x/a.png" })
      .returning({ id: schema.creativeAssets.id });
    assetId = asset!.id;
    const social = createFakeSocialProvider();
    const url = new URL(await social.connectUrl({ profileId: "p", platform: "metaads", redirectUrl: "http://localhost/cb" }));
    const connection = await upsertAdsConnection(db, brandId, (await social.getAccount("p", url.searchParams.get("accountId")!))!);
    const [usable] = await ads.listAdAccounts(connection.externalAccountId!);
    await selectAdAccount(db, brandId, connection.id, usable!);
    deps = {
      db,
      publisher: {} as Redis,
      storage: { url: async (key: string) => `https://cdn.test/${key}` } as unknown as Storage,
      ai: aiConfig({ AI_PROVIDER: "fake" }),
      fetcher: createSafeFetcher(),
      social,
      ads,
      adLibrary: createFakeAdLibrary(),
      blog: { credentialsKey: null, publish: async () => ({ liveUrl: null }) },
      log: pino({ level: "silent" }),
    };
  });

  afterAll(async () => {
    await db.delete(schema.organization).where(eq(schema.organization.id, teamId));
    await deps.fetcher.close();
    await db.$client.end();
  });

  it("lanza en pausa, activa, registra la campaña y trae métricas", async () => {
    const launch = vi.spyOn(ads, "launch");
    const draftId = await launchingDraft("Lanzada");
    await processAds(deps, { kind: "launch", brandId, draftId });
    expect(launch.mock.calls[0]![0]).toMatchObject({ dailyBudget: 5, countries: ["CL"], goal: "traffic", creatives: [{ media: { type: "image", url: "https://cdn.test/brands/x/a.png" } }] });
    const draft = await getAdDraft(db, brandId, draftId);
    expect(draft.status).toBe("launched");
    const [campaign] = await db.select().from(schema.adCampaigns).where(eq(schema.adCampaigns.id, draft.campaignId!));
    expect(campaign).toMatchObject({ status: "active", createdByChizpa: true });
    const insights = await db.select().from(schema.adInsightsDaily).where(eq(schema.adInsightsDaily.campaignExternalId, campaign!.externalId));
    expect(insights.length).toBeGreaterThan(0);

    // Un segundo job del mismo borrador no relanza.
    await processAds(deps, { kind: "launch", brandId, draftId });
    expect(launch).toHaveBeenCalledTimes(1);
    launch.mockRestore();

    // Pausa pedida al agente: cambia en Meta y localmente.
    const setStatus = vi.spyOn(ads, "setCampaignStatus");
    await processAds(deps, { kind: "status", brandId, campaignId: campaign!.id, status: "paused" });
    expect(setStatus).toHaveBeenCalledWith(campaign!.externalId, "paused");
    const [paused] = await db.select().from(schema.adCampaigns).where(eq(schema.adCampaigns.id, campaign!.id));
    expect(paused?.status).toBe("paused");
    setStatus.mockRestore();
  });

  it("si Meta rechaza, el borrador queda fallido con el motivo", async () => {
    const failing: AdsProvider = { ...ads, launch: async () => Promise.reject(new SocialProviderError("Texto no permitido", 400)) };
    const draftId = await launchingDraft("Rechazada");
    await processAds({ ...deps, ads: failing }, { kind: "launch", brandId, draftId });
    expect(await getAdDraft(db, brandId, draftId)).toMatchObject({ status: "failed", error: "Meta rechazó la campaña: Texto no permitido" });
  });
});
