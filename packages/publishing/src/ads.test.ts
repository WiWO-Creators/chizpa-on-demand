/**
 * Meta Ads: estados, rangos y ciclo del borrador contra Postgres real (este
 * último se omite sin `TEST_DATABASE_URL`).
 */
import { createDb, schema, type Database } from "@chizpa/db";
import { createFakeAdsProvider, createFakeSocialProvider } from "@chizpa/integrations";
import { adLaunchProblems, adDraftStateSchema } from "@chizpa/shared";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  adsStatsInRange,
  createAdDraft,
  failAdLaunch,
  getAdAccount,
  getAdsConnection,
  listCampaignsWithMetrics,
  normalizeCampaignStatus,
  rangeDays,
  recordAdLaunch,
  recordCampaignDay,
  removeAdsConnection,
  saveAdDraft,
  selectAdAccount,
  startAdLaunch,
  upsertAdsConnection,
} from "./ads";

const dbUrl = process.env.TEST_DATABASE_URL;

describe("reglas de Meta Ads", () => {
  it("normaliza los estados de Meta", () => {
    expect(normalizeCampaignStatus("ACTIVE")).toBe("active");
    expect(normalizeCampaignStatus("IN_PROCESS")).toBe("pending_review");
    expect(normalizeCampaignStatus("PENDING_BILLING_INFO")).toBe("billing_required");
    expect(normalizeCampaignStatus("DISAPPROVED")).toBe("rejected");
    expect(normalizeCampaignStatus("algo")).toBe("unknown");
  });

  it("lista los días del rango, inclusive", () => {
    expect(rangeDays({ from: "2026-02-27", to: "2026-03-02" })).toEqual(["2026-02-27", "2026-02-28", "2026-03-01", "2026-03-02"]);
  });

  it("exige textos, presupuesto mínimo, países fuera de la UE y pixel para conversiones", () => {
    const empty = adDraftStateSchema.parse({});
    expect(adLaunchProblems(empty, { minimumDailyBudget: 1, hasPixel: false })).toEqual(["creatives", "budget", "countries"]);
    const state = adDraftStateSchema.parse({
      creatives: [{ assetId: crypto.randomUUID(), primaryText: "Hola", headline: "Oferta", url: "http://sin-tls.com" }],
      dailyBudget: 4,
      countries: ["CL", "ES"],
      optimization: "purchase",
    });
    expect(adLaunchProblems(state, { minimumDailyBudget: 5, hasPixel: false })).toEqual(["copy", "budget", "euCountries", "pixel"]);
  });
});

describe.skipIf(!dbUrl)("Meta Ads en base de datos", () => {
  let db: Database;
  let brandId: string;
  let assetId: string;
  const teamId = crypto.randomUUID();
  const ads = createFakeAdsProvider();
  const social = createFakeSocialProvider();

  /** Cuenta `metaads` del proveedor falso. */
  async function fakeConnection() {
    const url = new URL(await social.connectUrl({ profileId: "p", platform: "metaads", redirectUrl: "http://localhost/cb" }));
    return (await social.getAccount("p", url.searchParams.get("accountId")!))!;
  }

  beforeAll(async () => {
    db = createDb(dbUrl, { max: 5 });
    await db.insert(schema.organization).values({ id: teamId, name: "Ads", slug: `ads-${teamId}` });
    const [brand] = await db.insert(schema.brands).values({ teamId, name: "Ads" }).returning();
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

  it("conecta, elige cuenta, lanza una sola vez y suma métricas", async () => {
    const connection = await upsertAdsConnection(db, brandId, await fakeConnection());
    expect((await getAdsConnection(db, brandId))?.id).toBe(connection.id);

    const [usable, unusable] = await ads.listAdAccounts(connection.externalAccountId!);
    await expect(selectAdAccount(db, brandId, connection.id, unusable!)).rejects.toMatchObject({ code: "VALIDATION" });
    const account = await selectAdAccount(db, brandId, connection.id, usable!);

    const draft = await createAdDraft(db, brandId, null, { name: "Prueba" });
    await expect(startAdLaunch(db, brandId, draft.id)).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(
      saveAdDraft(db, brandId, draft.id, { step: 2, state: adDraftStateSchema.parse({ creatives: [{ assetId: crypto.randomUUID() }] }) }),
    ).rejects.toMatchObject({ code: "VALIDATION" });

    const state = adDraftStateSchema.parse({
      name: "Prueba",
      creatives: [{ assetId, primaryText: "Texto", headline: "Titular", url: "https://example.com" }],
      dailyBudget: 5,
      countries: ["CL"],
    });
    await saveAdDraft(db, brandId, draft.id, { step: 4, state });
    const launching = await startAdLaunch(db, brandId, draft.id);
    expect(launching.status).toBe("launching");
    await expect(startAdLaunch(db, brandId, draft.id)).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(saveAdDraft(db, brandId, draft.id, { step: 4, state })).rejects.toMatchObject({ code: "CONFLICT" });

    const result = await ads.launch({
      connectionId: connection.externalAccountId!,
      adAccountId: account.externalId,
      name: "Prueba",
      adSetName: "Prueba",
      existingCampaignId: null,
      goal: "traffic",
      dailyBudget: 5,
      countries: ["CL"],
      creatives: [],
      pixelId: null,
      idempotencyKey: draft.id,
    });
    const campaign = await recordAdLaunch(db, launching, account, result, "active");
    expect(campaign).toMatchObject({ status: "active", dailyBudget: 5, createdByChizpa: true });

    await recordCampaignDay(db, account.id, "2026-11-10", [
      { campaignId: campaign.externalId, name: "Prueba", status: "ACTIVE", spend: 3.45, impressions: 1000, clicks: 20 },
      { campaignId: "externa", name: "Fuera de Chizpa", status: "PAUSED", spend: 1, impressions: 10, clicks: 1 },
    ]);
    const range = { from: "2026-11-09", to: "2026-11-11" };
    const campaigns = await listCampaignsWithMetrics(db, account.id, range);
    expect(campaigns.map((entry) => [entry.name, entry.spendMinor, entry.status])).toEqual(
      expect.arrayContaining([
        ["Prueba", 345, "active"],
        ["Fuera de Chizpa", 100, "paused"],
      ]),
    );
    const stats = await adsStatsInRange(db, account.id, range);
    expect(stats.summary).toEqual({ spendMinor: 445, impressions: 1010, linkClicks: 21 });
    expect(stats.daily.map((entry) => entry.spendMinor)).toEqual([0, 445, 0]);

    await removeAdsConnection(db, brandId);
    expect(await getAdAccount(db, brandId)).toBeNull();
    expect(await getAdsConnection(db, brandId)).toBeNull();
  });

  it("un lanzamiento fallido vuelve a edición al guardar", async () => {
    const draft = await createAdDraft(db, brandId, null);
    await db.update(schema.adDrafts).set({ status: "launching" }).where(eq(schema.adDrafts.id, draft.id));
    await failAdLaunch(db, draft.id, "Meta rechazó el anuncio");
    const saved = await saveAdDraft(db, brandId, draft.id, { step: 3, state: adDraftStateSchema.parse({}) });
    expect(saved).toMatchObject({ status: "editing", error: null, step: 3 });
  });
});
