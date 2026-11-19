/**
 * Automatizaciones SEO. Lo que toca Postgres se omite sin `TEST_DATABASE_URL`.
 */
import { createDb, schema, type Database } from "@chizpa/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { savePlanIdeas, saveSeoConnection } from "./seo-articles";
import {
  autoApproveDrafts,
  claimWeeklyIdeaRuns,
  dueAutoWrites,
  freeWeeklySlots,
  getSeoAutomations,
  isLocalMonday,
  nextWeekSlots,
  saveSeoAutomations,
} from "./seo-automations";

const dbUrl = process.env.TEST_DATABASE_URL;
const DAY = 86_400_000;
/** Lunes 2026-11-16 a las 08:00 en Santiago (UTC-3). */
const MONDAY = new Date("2026-11-16T11:00:00Z");
const TZ = "America/Santiago";

describe("semana de ideas", () => {
  it("reconoce el lunes en la zona de la marca", () => {
    expect(isLocalMonday(TZ, MONDAY)).toBe(true);
    expect(isLocalMonday(TZ, new Date("2026-11-16T02:00:00Z"))).toBe(false);
    expect(isLocalMonday("Asia/Tokyo", new Date("2026-11-15T16:00:00Z"))).toBe(true);
  });

  it("reparte el ritmo semanal de lunes a domingo de la semana siguiente", () => {
    const slots = nextWeekSlots(TZ, 3, MONDAY);
    expect(slots.map((slot) => slot.toISOString())).toEqual(["2026-11-23T13:00:00.000Z", "2026-11-25T13:00:00.000Z", "2026-11-27T13:00:00.000Z"]);
    expect(nextWeekSlots(TZ, 7, MONDAY)).toHaveLength(7);
    expect(new Set(nextWeekSlots(TZ, 7, MONDAY).map(Number)).size).toBe(7);
  });
});

describe.skipIf(!dbUrl)("automatizaciones SEO", () => {
  let db: Database;
  let brandId: string;
  const teamId = crypto.randomUUID();
  const userId = crypto.randomUUID();

  beforeAll(async () => {
    db = createDb(dbUrl, { max: 5 });
    await db.insert(schema.user).values({ id: userId, name: "Ana", email: `${userId}@example.com` });
    await db.insert(schema.organization).values({ id: teamId, name: "Auto", slug: `auto-${teamId}` });
    await db.insert(schema.member).values({ id: crypto.randomUUID(), organizationId: teamId, userId, role: "owner" });
    const [brand] = await db.insert(schema.brands).values({ teamId, name: "Auto", timezone: TZ }).returning({ id: schema.brands.id });
    brandId = brand!.id;
  });

  afterAll(async () => {
    await db.delete(schema.organization).where(eq(schema.organization.id, teamId));
    await db.delete(schema.user).where(eq(schema.user.id, userId));
    await db.$client.end();
  });

  const settings = { postsPerWeek: 2, autoIdeas: true, autoWrite: true, autoApprove: false };

  it("exige el calendario y un blog conectado para aprobar solo", async () => {
    expect(await getSeoAutomations(db, brandId)).toBeNull();
    await expect(saveSeoAutomations(db, brandId, userId, settings)).rejects.toMatchObject({ code: "VALIDATION", details: { reason: "needsSetup" } });
    await savePlanIdeas(db, brandId, 1, [], []);
    await expect(saveSeoAutomations(db, brandId, userId, { ...settings, autoApprove: true })).rejects.toMatchObject({ code: "ACCOUNT_REQUIRED" });
    expect(await saveSeoAutomations(db, brandId, userId, settings)).toEqual({ automations: settings, scheduled: 0 });
    expect(await getSeoAutomations(db, brandId)).toEqual(settings);
  });

  it("toma una sola pasada de ideas por lunes y no repite fechas ya cubiertas", async () => {
    // La base puede tener otras marcas con ideas automáticas (e2e): se mira solo la del test.
    const own = async (at: Date) => (await claimWeeklyIdeaRuns(db, at)).filter((claimed) => claimed.brandId === brandId);
    const [run] = await own(MONDAY);
    expect(run).toEqual({ brandId, timezone: TZ, postsPerWeek: 2 });
    expect(await own(new Date(MONDAY.getTime() + 3_600_000))).toEqual([]);
    expect(await own(new Date(MONDAY.getTime() + 7 * DAY))).toHaveLength(1);

    const slots = await freeWeeklySlots(db, run!, MONDAY);
    expect(slots).toHaveLength(2);
    await savePlanIdeas(db, brandId, 2, [{ topic: "Tostado", keyword: "tostado", format: "how_to" }], slots);
    expect(await freeWeeklySlots(db, run!, MONDAY)).toEqual(slots.slice(1));
  });

  it("escribe las ideas de los próximos siete días sin error y a nombre de un miembro", async () => {
    const now = new Date();
    const [soon, later, failed] = await savePlanIdeas(
      db,
      brandId,
      2,
      ["Molienda", "Prensa francesa", "Filtros"].map((topic) => ({ topic, keyword: topic, format: "faq" })),
      [new Date(now.getTime() + DAY), new Date(now.getTime() + 10 * DAY), new Date(now.getTime() + 2 * DAY)],
    );
    await db.update(schema.seoArticles).set({ error: "sin créditos" }).where(eq(schema.seoArticles.id, failed!.id));
    const due = await dueAutoWrites(db, now, 10);
    expect(due).toContainEqual({ articleId: soon!.id, brandId, teamId, userId });
    expect(due.map((row) => row.articleId)).not.toContain(later!.id);
    expect(due.map((row) => row.articleId)).not.toContain(failed!.id);

    await db.delete(schema.member).where(eq(schema.member.userId, userId));
    expect(await dueAutoWrites(db, now, 10)).toEqual([]);
    await db.insert(schema.member).values({ id: crypto.randomUUID(), organizationId: teamId, userId, role: "owner" });
  });

  it("programa los borradores futuros al activar la aprobación y al terminar de escribir", async () => {
    const [asset] = await db.insert(schema.creativeAssets).values({ brandId, teamId, assetType: "blog", status: "ready" }).returning({ id: schema.creativeAssets.id });
    await db.insert(schema.blogAssets).values({ assetId: asset!.id, title: "Café", slug: "cafe", bodyMd: "# Café" });
    const [future, past] = await db
      .insert(schema.seoArticles)
      .values([
        { brandId, topic: "Futuro", status: "draft" as const, blogAssetId: asset!.id, scheduledAt: new Date(Date.now() + DAY) },
        { brandId, topic: "Vencido", status: "draft" as const, blogAssetId: asset!.id, scheduledAt: new Date(Date.now() - DAY) },
      ])
      .returning();
    expect(await autoApproveDrafts(db, brandId)).toBe(0);

    await saveSeoConnection(db, brandId, { provider: "custom", config: { blogPageUrl: "https://example.com/blog", publishKey: crypto.randomUUID() }, secretEnc: null, canAutoPublish: true });
    expect(await saveSeoAutomations(db, brandId, userId, { ...settings, autoApprove: true })).toMatchObject({ scheduled: 1 });
    const status = async (id: string) => (await db.select().from(schema.seoArticles).where(eq(schema.seoArticles.id, id)))[0]!.status;
    expect(await status(future!.id)).toBe("scheduled");
    expect(await status(past!.id)).toBe("draft");

    await db.update(schema.seoArticles).set({ status: "draft" }).where(eq(schema.seoArticles.id, future!.id));
    expect(await autoApproveDrafts(db, brandId, past!.id)).toBe(0);
    expect(await autoApproveDrafts(db, brandId, future!.id)).toBe(1);
  });
});
