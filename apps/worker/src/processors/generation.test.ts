/**
 * Integración del ciclo de generación contra Postgres real, con almacenamiento
 * y Redis falsos y el proveedor `fake`. Se omite sin `TEST_DATABASE_URL`.
 */
import { aiConfig, generateVideo } from "@chizpa/ai";
import { balanceOf, grant, reconcile, reserve } from "@chizpa/credits";
import { createDb, schema, settleCarousel, type Database } from "@chizpa/db";
import { createFakeAdLibrary, createFakeAdsProvider, createFakeSocialProvider } from "@chizpa/integrations";
import { createSafeFetcher } from "@chizpa/scrape";
import type { WidgetPayload } from "@chizpa/shared";
import type { Storage } from "@chizpa/storage";
import { appendItem } from "@chizpa/threads";
import { eq, inArray } from "drizzle-orm";
import { unzipSync } from "fflate";
import type { Redis } from "ioredis";
import type { Readable } from "node:stream";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { WorkerDeps } from "../deps";
import { processExport } from "./export";
import { failGeneration } from "./generation";
import { processImage } from "./image";
import { purgeTrash } from "./maintenance";
import { processText } from "./text";
import { processVideo, videoFormat } from "./video";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("generación en el worker", () => {
  let db: Database;
  let deps: WorkerDeps;
  const files = new Map<string, Uint8Array | string>();
  const published: string[] = [];
  const teamId = crypto.randomUUID();
  let brandId: string;
  let threadId: string;

  /** Asset `pending` con reserva y widget, como lo deja la tool del agente. */
  async function pendingAsset(type: "image" | "email") {
    const [asset] = await db.insert(schema.creativeAssets).values({ brandId, teamId, assetType: type, aspectRatio: "1:1" }).returning();
    const reservation = await reserve(db, { teamId, operation: type === "image" ? "chat_image" : "email_concept", ref: `asset:${asset!.id}` });
    const item = await appendItem(db, threadId, "widget", { widget: { kind: "asset.preview", assets: [{ id: asset!.id, type, status: "pending" }] } }, "in_progress");
    return { asset: asset!, reservation, item, job: { assetId: asset!.id, reservationId: reservation.id, teamId, brandId, threadId, itemId: item.id } };
  }

  beforeAll(async () => {
    db = createDb(url, { max: 5 });
    await db.insert(schema.organization).values({ id: teamId, name: "Worker", slug: `worker-${teamId}` });
    const [brand] = await db.insert(schema.brands).values({ teamId, name: "Café Test" }).returning();
    brandId = brand!.id;
    const [thread] = await db.insert(schema.threads).values({ brandId, teamId }).returning();
    threadId = thread!.id;
    await grant(db, { teamId, source: "topup", amountHundredths: 3_000, ref: "worker-test" });
    const storage = {
      ensureBucket: async () => undefined,
      put: async (key: string, body: Uint8Array | string) => void files.set(key, body),
      putStream: async (key: string, body: Readable) => void files.set(key, Buffer.concat(await body.toArray())),
      get: async (key: string) => files.get(key) as Uint8Array,
      url: async (key: string) => `https://cdn.test/${key}`,
      downloadUrl: async (key: string) => `https://cdn.test/${key}?download`,
      uploadUrl: async (key: string) => `https://cdn.test/${key}?upload`,
      getHead: async () => new Uint8Array(),
      head: async (key: string) => (files.has(key) ? { size: 1, contentType: undefined } : null),
      remove: async (keys: string[]) => keys.forEach((key) => files.delete(key)),
    } satisfies Storage;
    const publisher = { publish: async (channel: string, message: string) => published.push(`${channel} ${message}`) } as unknown as Redis;
    deps = { db, publisher, storage, ai: aiConfig({ AI_PROVIDER: "fake" }), fetcher: createSafeFetcher(), social: createFakeSocialProvider(), ads: createFakeAdsProvider(), adLibrary: createFakeAdLibrary(), blog: { credentialsKey: null, publish: async () => ({ liveUrl: null }) }, log: pino({ level: "silent" }) };
  });

  afterAll(async () => {
    await db.delete(schema.organization).where(eq(schema.organization.id, teamId));
    await db.$client.end();
  });

  it("imagen: sube archivos, captura créditos y actualiza el widget", async () => {
    const { asset, reservation, item, job } = await pendingAsset("image");
    await processImage(deps, { ...job, prompt: "Latte art", aspectRatio: "1:1", referenceAssetIds: [] });

    const [ready] = await db.select().from(schema.creativeAssets).where(eq(schema.creativeAssets.id, asset.id));
    expect(ready).toMatchObject({ status: "ready", width: 1024, height: 1024 });
    expect(files.has(ready!.fileKey!)).toBe(true);
    const [held] = await db.select().from(schema.creditReservations).where(eq(schema.creditReservations.id, reservation.id));
    expect(held?.status).toBe("captured");
    const [widget] = await db.select().from(schema.threadItems).where(eq(schema.threadItems.id, item.id));
    const payload = widget!.payload as unknown as WidgetPayload;
    expect(widget!.status).toBe("done");
    expect(payload.widget).toMatchObject({ kind: "asset.preview", assets: [{ status: "ready", thumbUrl: expect.stringContaining("thumb.webp") }] });
    expect(published.some((line) => line.startsWith(`progress:${threadId}`))).toBe(true);

    await processImage(deps, { ...job, prompt: "Latte art", aspectRatio: "1:1", referenceAssetIds: [] });
    expect((await reconcile(db, teamId)).ok).toBe(true);
  });

  it("registra una sola fila de costo de proveedor por job, aunque se repita", async () => {
    const { asset, reservation, job } = await pendingAsset("image");
    const input = { ...job, prompt: "Latte art", aspectRatio: "1:1" as const, referenceAssetIds: [] };
    await processImage(deps, input);
    await processImage(deps, input);

    const rows = await db.select().from(schema.providerCosts).where(eq(schema.providerCosts.reservationId, reservation.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ teamId, brandId, assetId: asset.id, provider: "fake", costMicros: 0, creditsHundredths: reservation.amountHundredths });
  });

  it("video: anima una imagen de la marca, guarda MP4 y portada y cobra por segundo", async () => {
    const [image] = await db.insert(schema.creativeAssets).values({ brandId, teamId, assetType: "image", status: "ready", fileKey: "video/start.png" }).returning();
    files.set("video/start.png", new Uint8Array([1]));
    const [asset] = await db.insert(schema.creativeAssets).values({ brandId, teamId, assetType: "video", aspectRatio: "9:16" }).returning();
    const reservation = await reserve(db, { teamId, operation: "video_image_to_video", ref: `asset:${asset!.id}` });
    const job = { kind: "generate" as const, assetId: asset!.id, reservationId: reservation.id, teamId, brandId, threadId: null, itemId: null };

    await processVideo(deps, { ...job, prompt: "Vapor del café", aspectRatio: "9:16", durationSeconds: 5, imageAssetId: image!.id });
    const [ready] = await db.select().from(schema.creativeAssets).where(eq(schema.creativeAssets.id, asset!.id));
    expect(ready).toMatchObject({ status: "ready", mime: "video/mp4", aspectRatio: "9:16" });
    expect(ready!.durationMs).toBeGreaterThan(4_000);
    expect(ready!.height!).toBeGreaterThan(ready!.width!);
    expect(files.has(ready!.thumbKey!)).toBe(true);
    const [held] = await db.select().from(schema.creditReservations).where(eq(schema.creditReservations.id, reservation.id));
    expect(held?.status).toBe("captured");

    expect(videoFormat({ ...job, prompt: "", aspectRatio: "4:5", durationSeconds: 7, imageAssetId: null })).toEqual({ aspectRatio: "9:16", durationSeconds: 5 });
  });

  it("video: falla si la imagen inicial es de otra marca", async () => {
    const [asset] = await db.insert(schema.creativeAssets).values({ brandId, teamId, assetType: "video" }).returning();
    const reservation = await reserve(db, { teamId, operation: "video_image_to_video", ref: `asset:${asset!.id}` });
    const job = { kind: "generate" as const, assetId: asset!.id, reservationId: reservation.id, teamId, brandId, threadId: null, itemId: null };
    await expect(
      processVideo(deps, { ...job, prompt: "x", aspectRatio: "1:1", durationSeconds: 5, imageAssetId: crypto.randomUUID() }),
    ).rejects.toThrow("imagen inicial");
  });

  it("carrusel: queda listo solo cuando terminan todas las slides, y falla si una falla", async () => {
    const [carousel] = await db.insert(schema.creativeAssets).values({ brandId, teamId, assetType: "carousel", aspectRatio: "4:5" }).returning();
    const [reused] = await db.insert(schema.creativeAssets).values({ brandId, teamId, assetType: "image", status: "ready", fileKey: "c/0.png", thumbKey: "c/0.webp" }).returning();
    const { asset: fresh, job } = await pendingAsset("image");
    await db.insert(schema.carouselSlides).values([
      { assetId: carousel!.id, position: 0, imageAssetId: reused!.id },
      { assetId: carousel!.id, position: 1, imageAssetId: fresh.id },
    ]);
    const item = await appendItem(db, threadId, "widget", { widget: { kind: "asset.preview", assets: [{ id: carousel!.id, type: "carousel", status: "pending" }] } }, "in_progress");
    const target = { assetId: carousel!.id, threadId, itemId: item.id };

    await processImage(deps, { ...job, threadId: null, itemId: null, prompt: "Slide", aspectRatio: "4:5", referenceAssetIds: [], carousel: target });
    const [ready] = await db.select().from(schema.creativeAssets).where(eq(schema.creativeAssets.id, carousel!.id));
    expect(ready).toMatchObject({ status: "ready", fileKey: "c/0.png", thumbKey: "c/0.webp" });
    const [widget] = await db.select().from(schema.threadItems).where(eq(schema.threadItems.id, item.id));
    expect((widget!.payload as unknown as WidgetPayload).widget).toMatchObject({ kind: "asset.preview", assets: [{ id: carousel!.id, status: "ready" }] });

    const [other] = await db.insert(schema.creativeAssets).values({ brandId, teamId, assetType: "carousel" }).returning();
    const [broken] = await db.insert(schema.creativeAssets).values({ brandId, teamId, assetType: "image", status: "failed" }).returning();
    await db.insert(schema.carouselSlides).values([{ assetId: other!.id, position: 0, imageAssetId: broken!.id }]);
    expect((await settleCarousel(db, other!.id))?.status).toBe("failed");
    expect(await settleCarousel(db, other!.id)).toBeNull();
  });

  it("email: guarda el contenido con el título", async () => {
    const { asset, job } = await pendingAsset("email");
    await processText(deps, { ...job, kind: "email", request: "Bienvenida a nuevos clientes" });
    const [email] = await db.select().from(schema.emailAssets).where(eq(schema.emailAssets.assetId, asset.id));
    expect(email?.subject).toContain("Café Test");
  });

  it("traducción: email de la marca al idioma pedido; rechaza orígenes ajenos", async () => {
    const source = await pendingAsset("email");
    await processText(deps, { ...source.job, kind: "email", request: "Promo de otoño" });
    const { asset, job } = await pendingAsset("email");
    await processText(deps, { ...job, kind: "email", request: "", translation: { sourceAssetId: source.asset.id, language: "en" } });
    const [email] = await db.select().from(schema.emailAssets).where(eq(schema.emailAssets.assetId, asset.id));
    expect(email?.subject).toMatch(/^\[EN\] Café Test/);

    const foreign = await pendingAsset("email");
    await expect(processText(deps, { ...foreign.job, kind: "email", request: "", translation: { sourceAssetId: crypto.randomUUID(), language: "en" } })).rejects.toThrow("origen");
  });

  it("revisión: crea un email nuevo desde el de la marca y conserva el original", async () => {
    const source = await pendingAsset("email");
    await processText(deps, { ...source.job, kind: "email", request: "Promo de otoño" });
    const { asset, job } = await pendingAsset("email");
    const revision = { sourceAssetId: source.asset.id, instructions: "Acorta el titular" };
    await processText(deps, { ...job, kind: "email", request: revision.instructions, revision });
    const rows = await db.select().from(schema.emailAssets).where(inArray(schema.emailAssets.assetId, [source.asset.id, asset.id]));
    const original = rows.find((row) => row.assetId === source.asset.id);
    const revised = rows.find((row) => row.assetId === asset.id);
    expect(revised?.subject).toBe(`[Revisado] ${original?.subject}`);
    expect(revised?.html).toBe(original?.html);

    const foreign = await pendingAsset("email");
    const missing = { sourceAssetId: crypto.randomUUID(), instructions: "Cambia el botón" };
    await expect(processText(deps, { ...foreign.job, kind: "email", request: missing.instructions, revision: missing })).rejects.toThrow("origen");
  });

  it("blog SEO: con aprobación automática y blog conectado queda programado al escribirse", async () => {
    const { asset, job } = await pendingAsset("email");
    await db.update(schema.creativeAssets).set({ assetType: "blog" }).where(eq(schema.creativeAssets.id, asset.id));
    await db.insert(schema.seoPlans).values({ brandId, autoApprove: true });
    await db.insert(schema.seoConnections).values({ brandId, provider: "custom", config: { blogPageUrl: "https://example.com/blog", publishKey: crypto.randomUUID() } });
    const [article] = await db
      .insert(schema.seoArticles)
      .values({ brandId, topic: "Tueste", status: "writing", scheduledAt: new Date(Date.now() + 86_400_000) })
      .returning();
    await processText(deps, { ...job, kind: "blog", request: "Artículo SEO: Tueste.", seoArticleId: article!.id });
    const [row] = await db.select().from(schema.seoArticles).where(eq(schema.seoArticles.id, article!.id));
    expect(row).toMatchObject({ status: "scheduled", blogAssetId: asset.id });
  });

  it("traducción: dobla un video y conserva su formato", async () => {
    const original = await generateVideo(deps.ai, { prompt: "Origen", aspectRatio: "1:1", durationSeconds: 5 });
    files.set("dub/source.mp4", original.bytes);
    const [source] = await db.insert(schema.creativeAssets).values({ brandId, teamId, assetType: "video", status: "ready", aspectRatio: "1:1", fileKey: "dub/source.mp4", durationMs: 5_000 }).returning();
    const [asset] = await db.insert(schema.creativeAssets).values({ brandId, teamId, assetType: "video" }).returning();
    await grant(db, { teamId, source: "topup", amountHundredths: 1_000, ref: `dub-${asset!.id}` });
    const reservation = await reserve(db, { teamId, operation: "video_translate", units: 5, ref: `asset:${asset!.id}` });

    await processVideo(deps, { kind: "translate", assetId: asset!.id, reservationId: reservation.id, teamId, brandId, threadId: null, itemId: null, sourceAssetId: source!.id, language: "pt" });
    const [ready] = await db.select().from(schema.creativeAssets).where(eq(schema.creativeAssets.id, asset!.id));
    expect(ready).toMatchObject({ status: "ready", mime: "video/mp4", aspectRatio: "1:1" });
    expect(ready!.durationMs).toBeGreaterThan(4_000);
    const [held] = await db.select().from(schema.creditReservations).where(eq(schema.creditReservations.id, reservation.id));
    expect(held).toMatchObject({ status: "captured", amountHundredths: 835 });
  });

  it("subtítulos: crea el video con el formato del original y rechaza orígenes ajenos", async () => {
    const original = await generateVideo(deps.ai, { prompt: "Origen", aspectRatio: "9:16", durationSeconds: 5 });
    files.set("cap/source.mp4", original.bytes);
    const [source] = await db.insert(schema.creativeAssets).values({ brandId, teamId, assetType: "video", status: "ready", aspectRatio: "9:16", fileKey: "cap/source.mp4", durationMs: 5_000 }).returning();
    const [asset, other] = await db.insert(schema.creativeAssets).values([0, 1].map(() => ({ brandId, teamId, assetType: "video" as const }))).returning();
    await grant(db, { teamId, source: "topup", amountHundredths: 1_000, ref: `cap-${asset!.id}` });
    const reservation = await reserve(db, { teamId, operation: "video_add_subtitles", ref: `asset:${asset!.id}` });
    const job = { kind: "captions" as const, assetId: asset!.id, reservationId: reservation.id, teamId, brandId, threadId: null, itemId: null, sourceAssetId: source!.id, language: "es" };

    await processVideo(deps, job);
    const [ready] = await db.select().from(schema.creativeAssets).where(eq(schema.creativeAssets.id, asset!.id));
    expect(ready).toMatchObject({ status: "ready", mime: "video/mp4", aspectRatio: "9:16" });
    await expect(processVideo(deps, { ...job, assetId: other!.id, sourceAssetId: crypto.randomUUID() })).rejects.toThrow("origen");
  });

  it("AI UGC: genera el video del actor y rechaza productos de otra marca", async () => {
    const [asset] = await db.insert(schema.creativeAssets).values({ brandId, teamId, assetType: "video" }).returning();
    await grant(db, { teamId, source: "topup", amountHundredths: 1_200, ref: `ugc-${asset!.id}` });
    const reservation = await reserve(db, { teamId, operation: "video_speaking_ai_ugc", units: 8, ref: `asset:${asset!.id}` });
    const job = { kind: "ugc" as const, assetId: asset!.id, reservationId: reservation.id, teamId, brandId, threadId: null, itemId: null, actorId: "mateo", script: "Hola", aspectRatio: "9:16", durationSeconds: 8 };

    await processVideo(deps, { ...job, productAssetId: null });
    const [ready] = await db.select().from(schema.creativeAssets).where(eq(schema.creativeAssets.id, asset!.id));
    expect(ready).toMatchObject({ status: "ready", mime: "video/mp4", aspectRatio: "9:16" });
    expect(ready!.durationMs).toBeGreaterThan(7_000);

    const [other] = await db.insert(schema.creativeAssets).values({ brandId, teamId, assetType: "video" }).returning();
    await expect(processVideo(deps, { ...job, assetId: other!.id, productAssetId: crypto.randomUUID() })).rejects.toThrow("producto");
    await expect(processVideo(deps, { ...job, assetId: other!.id, actorId: "nadie", productAssetId: null })).rejects.toThrow("Actor");
  });

  it("purga solo la papelera vencida y borra sus archivos", async () => {
    const old = new Date(Date.now() - 31 * 86_400_000);
    const [expired, recent] = await db
      .insert(schema.creativeAssets)
      .values([
        { brandId, teamId, assetType: "image", status: "ready", fileKey: "purge/old.png", deletedAt: old },
        { brandId, teamId, assetType: "image", status: "ready", fileKey: "purge/new.png", deletedAt: new Date() },
      ])
      .returning();
    files.set("purge/old.png", "x");
    files.set("purge/new.png", "x");
    expect(await purgeTrash(deps, new Date())).toBeGreaterThanOrEqual(1);
    const left = await db.select({ id: schema.creativeAssets.id }).from(schema.creativeAssets).where(eq(schema.creativeAssets.brandId, brandId));
    expect(left.map((row) => row.id)).toContain(recent!.id);
    expect(left.map((row) => row.id)).not.toContain(expired!.id);
    expect(files.has("purge/old.png")).toBe(false);
    expect(files.has("purge/new.png")).toBe(true);
  });

  it("export: arma un ZIP con imágenes y textos e ignora los borrados", async () => {
    const [image, email, trashed] = await db
      .insert(schema.creativeAssets)
      .values([
        { brandId, teamId, assetType: "image", status: "ready", fileKey: "export/a.png", title: "Latte" },
        { brandId, teamId, assetType: "email", status: "ready", title: "Promo" },
        { brandId, teamId, assetType: "image", status: "ready", fileKey: "export/b.png", deletedAt: new Date() },
      ])
      .returning();
    await db.insert(schema.emailAssets).values({ assetId: email!.id, subject: "Hola", html: "<p>Hola</p>" });
    files.set("export/a.png", new Uint8Array([1, 2, 3]));

    const result = await processExport(deps, "exp-1", { brandId, userId: "u", assetIds: [image!.id, email!.id, trashed!.id] });
    expect(result.files).toBe(2);
    const entries = unzipSync(files.get(result.key) as Uint8Array);
    expect(Object.keys(entries).sort()).toEqual(["001-Latte.png", "002-Promo.html"]);
    expect(Array.from(entries["001-Latte.png"]!)).toEqual([1, 2, 3]);
    await expect(processExport(deps, "exp-2", { brandId, userId: "u", assetIds: [trashed!.id] })).rejects.toThrow();
  });

  it("fallo definitivo: asset failed y créditos devueltos", async () => {
    const before = await balanceOf(db, teamId);
    const { asset, job } = await pendingAsset("image");
    await failGeneration(deps, job, new Error("proveedor caído"));
    const [failed] = await db.select().from(schema.creativeAssets).where(eq(schema.creativeAssets.id, asset.id));
    expect(failed?.status).toBe("failed");
    expect(await balanceOf(db, teamId)).toEqual(before);
    expect((await reconcile(db, teamId)).ok).toBe(true);
  });
});
