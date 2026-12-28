/**
 * Imagen con WiwoLab como proveedor (`IMAGE_MODEL=lab:...`) contra Postgres real y un Lab
 * falso local: reserva, captura, costo real en `provider_costs`, reembolso y reintentos.
 * Se omite sin `TEST_DATABASE_URL`.
 */
import { aiConfig, type FakeLab, LAB_UNAVAILABLE_MESSAGE, labCostMicros, labMaxPriceMilli, labPricing, LabModelNotFoundError, LabUnavailableError, resetLabModelsCache, startFakeLab } from "@chizpa/ai";
import { balanceOf, grant, reconcile, reserve } from "@chizpa/credits";
import { createDb, schema, type Database } from "@chizpa/db";
import { createFakeAdLibrary, createFakeAdsProvider, createFakeSocialProvider } from "@chizpa/integrations";
import { createSafeFetcher } from "@chizpa/scrape";
import type { Storage } from "@chizpa/storage";
import { and, eq } from "drizzle-orm";
import type { Redis } from "ioredis";
import type { Readable } from "node:stream";
import pino from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkerDeps } from "../deps";
import { failGeneration, isTerminalGenerationError } from "./generation";
import { processImage } from "./image";

const url = process.env.TEST_DATABASE_URL;
const API_KEY = "lab_live_clave_de_prueba_worker";
const CREDIT_USD = 0.00875;

describe.skipIf(!url)("imagen con Lab en el worker", () => {
  let db: Database;
  let deps: WorkerDeps;
  let lab: FakeLab;
  const files = new Map<string, Uint8Array | string>();
  const teamId = crypto.randomUUID();
  let brandId: string;

  /** Asset `pending` con su reserva, como lo deja la tool del agente. */
  async function pendingImage() {
    const [asset] = await db.insert(schema.creativeAssets).values({ brandId, teamId, assetType: "image", aspectRatio: "1:1" }).returning();
    const reservation = await reserve(db, { teamId, operation: "chat_image", ref: `asset:${asset!.id}` });
    const job = { assetId: asset!.id, reservationId: reservation.id, teamId, brandId, threadId: null, itemId: null, prompt: "Latte art", aspectRatio: "1:1" as const, referenceAssetIds: [] };
    return { asset: asset!, reservation, job };
  }

  const costRows = (reservationId: string) => db.select().from(schema.providerCosts).where(eq(schema.providerCosts.reservationId, reservationId));

  beforeAll(async () => {
    lab = await startFakeLab();
    vi.stubEnv("LAB_API_URL", lab.url);
    vi.stubEnv("LAB_API_KEY", API_KEY);
    vi.stubEnv("LAB_POLL_MS", "5");
    vi.stubEnv("LAB_POLL_MAX_MS", "10");
    vi.stubEnv("LAB_RETRY_BASE_MS", "5");
    vi.stubEnv("LAB_MAX_RETRIES", "0");
    vi.stubEnv("LAB_JOB_TIMEOUT_MS", "3000");
    db = createDb(url, { max: 5 });
    await db.insert(schema.organization).values({ id: teamId, name: "Worker Lab", slug: `worker-lab-${teamId}` });
    const [brand] = await db.insert(schema.brands).values({ teamId, name: "Café Lab" }).returning();
    brandId = brand!.id;
    await grant(db, { teamId, source: "topup", amountHundredths: 3_000, ref: "worker-lab-test" });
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
    const publisher = { publish: async () => 1 } as unknown as Redis;
    deps = { db, publisher, storage, ai: aiConfig({ IMAGE_MODEL: "lab:seedream-5.0" }), fetcher: createSafeFetcher(), social: createFakeSocialProvider(), ads: createFakeAdsProvider(), adLibrary: createFakeAdLibrary(), blog: { credentialsKey: null, publish: async () => ({ liveUrl: null }) }, log: pino({ level: "silent" }) };
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await lab.close();
    await db.delete(schema.organization).where(eq(schema.organization.id, teamId));
    await db.$client.end();
  });

  beforeEach(() => {
    lab.reset();
    resetLabModelsCache();
    vi.stubEnv("LAB_API_URL", lab.url);
    vi.stubEnv("LAB_API_KEY", API_KEY);
    vi.stubEnv("LAB_CREDIT_USD_BY_MODEL", "");
  });

  it("éxito: Lab genera, se captura la reserva y se guarda el costo real", async () => {
    lab.jobScripts.push({ runningPolls: 1, chargedMilli: 900 });
    const { asset, reservation, job } = await pendingImage();
    await processImage(deps, job);

    const [ready] = await db.select().from(schema.creativeAssets).where(eq(schema.creativeAssets.id, asset.id));
    expect(ready).toMatchObject({ status: "ready", mime: "image/png" });
    expect(files.has(ready!.fileKey!)).toBe(true);
    const [held] = await db.select().from(schema.creditReservations).where(eq(schema.creditReservations.id, reservation.id));
    expect(held?.status).toBe("captured");

    const post = lab.calls("POST", "/images")[0]!;
    expect(post.headers["idempotency-key"]).toBe(`chizpa:${reservation.id}:s0`);
    expect(post.headers.authorization).toBe(`Bearer ${API_KEY}`);
    expect(post.body).toMatchObject({ model: "seedream-5.0", externalRef: asset.id, count: 1 });
    expect(lab.calls("GET", "/models")).toHaveLength(1);
    expect(lab.calls("POST", "/quote")).toHaveLength(0);

    const rows = await costRows(reservation.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ provider: "lab", model: "seedream-5.0", outcome: "succeeded", costMicros: labCostMicros(900, CREDIT_USD), creditsHundredths: reservation.amountHundredths, externalCostMilli: 900 });
    expect(rows[0]?.externalJobId).toBeTruthy();
    expect((await reconcile(db, teamId)).ok).toBe(true);
  });

  it("un job repetido por la cola no genera ni cobra dos veces en Lab ni en Chizpa", async () => {
    const { reservation, job } = await pendingImage();
    await processImage(deps, job);
    await processImage(deps, job);
    expect(lab.createdJobs()).toBe(1);
    expect((await costRows(reservation.id)).filter((row) => row.outcome === "succeeded")).toHaveLength(1);
  });

  it("falla de Lab: el intento queda como fallido y el fallo definitivo devuelve los créditos", async () => {
    lab.jobScripts.push({ status: "failed", error: { code: "provider_error", message: "caído", retryable: true } });
    const before = await balanceOf(db, teamId);
    const { asset, reservation, job } = await pendingImage();
    await expect(processImage(deps, job)).rejects.toMatchObject({ code: "provider_error", retryable: true });

    const failedRows = await costRows(reservation.id);
    expect(failedRows).toHaveLength(1);
    expect(failedRows[0]).toMatchObject({ outcome: "failed", creditsHundredths: 0 });
    await failGeneration(deps, job, new Error("proveedor caído"));
    const [failed] = await db.select().from(schema.creativeAssets).where(eq(schema.creativeAssets.id, asset.id));
    expect(failed?.status).toBe("failed");
    expect(await balanceOf(db, teamId)).toEqual(before);
    expect((await reconcile(db, teamId)).ok).toBe(true);
  });

  it("reintento de la cola tras un job fallido: la llave nueva (:s1) genera y se captura", async () => {
    lab.jobScripts.push({ status: "failed", error: { code: "provider_error", message: "caído", retryable: true } }, { chargedMilli: 800 });
    const { reservation, job } = await pendingImage();
    await expect(processImage(deps, job)).rejects.toThrow();
    await processImage(deps, job);
    expect(lab.calls("POST", "/images").map((post) => post.headers["idempotency-key"])).toEqual([`chizpa:${reservation.id}:s0`, `chizpa:${reservation.id}:s0`, `chizpa:${reservation.id}:s1`]);
    const [held] = await db.select().from(schema.creditReservations).where(eq(schema.creditReservations.id, reservation.id));
    expect(held?.status).toBe("captured");
    const succeeded = (await costRows(reservation.id)).filter((row) => row.outcome === "succeeded");
    expect(succeeded).toHaveLength(1);
    expect(succeeded[0]).toMatchObject({ provider: "lab", costMicros: labCostMicros(800, CREDIT_USD) });
  });

  it("si la descarga falla, el reintento recupera el mismo job de Lab sin pagar otra generación", async () => {
    lab.downloads.push("server-error");
    const { reservation, job } = await pendingImage();
    await expect(processImage(deps, job)).rejects.toMatchObject({ status: 500 });
    await processImage(deps, job);
    expect(lab.createdJobs()).toBe(1);
    const rows = await costRows(reservation.id);
    expect(rows.filter((row) => row.outcome === "succeeded")).toHaveLength(1);
    expect(rows.find((row) => row.outcome === "succeeded")).toMatchObject({ provider: "lab", costMicros: labCostMicros(1000, CREDIT_USD) });
  });

  it("402 de Lab (saldo del socio): falla el intento, no se crea job y el fallo definitivo reembolsa", async () => {
    lab.imageFailures.push({ status: 402, body: { code: "insufficient_balance", detail: "Sin saldo", requiredMilli: 1000, availableMilli: 0 } });
    const before = await balanceOf(db, teamId);
    const { job } = await pendingImage();
    await expect(processImage(deps, job)).rejects.toMatchObject({ code: "insufficient_balance", status: 402 });
    expect(lab.createdJobs()).toBe(0);
    await failGeneration(deps, job, new Error("saldo"));
    expect(await balanceOf(db, teamId)).toEqual(before);
  });

  it("guardia de margen: si Lab cotiza sobre lo que deja el margen, no genera", async () => {
    lab.quotePriceMilli = 100_000_000;
    const { asset, job } = await pendingImage();
    await expect(processImage(deps, job)).rejects.toMatchObject({ code: "price_guard" });
    expect(lab.calls("POST", "/images")).toHaveLength(0);
    const [stored] = await db.select().from(schema.creativeAssets).where(and(eq(schema.creativeAssets.id, asset.id)));
    expect(stored?.status).not.toBe("ready");
  });

  describe("costo por modelo", () => {
    /** Deps con otro modelo de Lab como proveedor de imagen. */
    const withModel = (model: string): WorkerDeps => ({ ...deps, ai: aiConfig({ IMAGE_MODEL: `lab:${model}` }) });

    it("dos modelos con precios distintos: cada uno cobra y registra su propio costo real, con el USD/crédito que publica Lab", async () => {
      lab.modelCreditUsd["flux-2"] = 0.0175;
      lab.extraModels["flux-2"] = 3000;
      const cheap = await pendingImage();
      await processImage(deps, cheap.job);
      const dear = await pendingImage();
      await processImage(withModel("flux-2"), dear.job);

      expect(lab.calls("POST", "/images").map((post) => (post.body as { model: string }).model)).toEqual(["seedream-5.0", "flux-2"]);
      const [cheapRow] = await costRows(cheap.reservation.id);
      const [dearRow] = await costRows(dear.reservation.id);
      expect(cheapRow).toMatchObject({ model: "seedream-5.0", externalCostMilli: 1000, costMicros: labCostMicros(1000, CREDIT_USD) });
      expect(dearRow).toMatchObject({ model: "flux-2", externalCostMilli: 3000, costMicros: labCostMicros(3000, 0.0175) });
      expect(dearRow!.costMicros).toBe(cheapRow!.costMicros * 6);
    });

    it("sin priceUsd en el catálogo (Lab viejo) el costo usa LAB_CREDIT_USD como respaldo", async () => {
      lab.creditUsd = null;
      vi.stubEnv("LAB_CREDIT_USD", "0.0175");
      const { job, reservation } = await pendingImage();
      await processImage(deps, job);
      const [row] = await costRows(reservation.id);
      expect(row).toMatchObject({ model: "seedream-5.0", costMicros: labCostMicros(1000, 0.0175) });
    });

    it("la guardia de margen es por modelo: mismo precio en créditos de Lab, uno pasa y el otro se frena", async () => {
      lab.modelCreditUsd["flux-2"] = 0.0175;
      const first = await pendingImage();
      const pricing = labPricing(process.env);
      const max = labMaxPriceMilli(first.reservation.amountHundredths, pricing, 0.00875);
      expect(labMaxPriceMilli(first.reservation.amountHundredths, pricing, 0.0175)).toBeLessThan(max);
      // priceUsd llega redondeado a 6 decimales: el USD/crédito implícito puede diferir en una fracción de milli.
      const price = max - 2;
      lab.quotePriceMilli = price;
      lab.extraModels["flux-2"] = price;

      await processImage(deps, first.job);
      const second = await pendingImage();
      await expect(processImage(withModel("flux-2"), second.job)).rejects.toMatchObject({ code: "price_guard", retryable: false });
      expect(lab.calls("POST", "/images")).toHaveLength(1);
    });

    it("un modelo ausente del catálogo falla claro, sin job en Lab, y es terminal", async () => {
      const { job } = await pendingImage();
      const error = await processImage(withModel("fantasma"), job).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(LabModelNotFoundError);
      expect(isTerminalGenerationError(error)).toBe(true);
      expect(lab.calls("POST", "/images")).toHaveLength(0);
    });
  });

  describe("Lab caído (sin fallback)", () => {
    const DOWN_URL = "http://127.0.0.1:1/api/v1/partner";

    /** Fallo definitivo como lo ejecuta el worker: el asset queda fallido y la reserva liberada con el mensaje fijo. */
    async function expectReleasedWithFixedMessage(error: unknown, ctx: Awaited<ReturnType<typeof pendingImage>>, before: Awaited<ReturnType<typeof balanceOf>>) {
      expect(error).toBeInstanceOf(LabUnavailableError);
      expect(isTerminalGenerationError(error)).toBe(true);
      await failGeneration(deps, ctx.job, error);
      const [failed] = await db.select().from(schema.creativeAssets).where(eq(schema.creativeAssets.id, ctx.asset.id));
      expect(failed).toMatchObject({ status: "failed", error: LAB_UNAVAILABLE_MESSAGE });
      const [released] = await db.select().from(schema.creditReservations).where(eq(schema.creditReservations.id, ctx.reservation.id));
      expect(released?.status).toBe("released");
      expect(await balanceOf(db, teamId)).toEqual(before);
      expect((await reconcile(db, teamId)).ok).toBe(true);
    }

    it("conexión rechazada: error terminal, reserva liberada y mensaje fijo", async () => {
      vi.stubEnv("LAB_API_URL", DOWN_URL);
      const before = await balanceOf(db, teamId);
      const ctx = await pendingImage();
      const error = await processImage(deps, ctx.job).catch((e: unknown) => e);
      await expectReleasedWithFixedMessage(error, ctx, before);
    });

    it("503 persistente: error terminal, reserva liberada y mensaje fijo", async () => {
      lab.imageFailures.push({ status: 503 });
      const before = await balanceOf(db, teamId);
      const ctx = await pendingImage();
      const error = await processImage(deps, ctx.job).catch((e: unknown) => e);
      expect(error).toMatchObject({ status: 503 });
      await expectReleasedWithFixedMessage(error, ctx, before);
      expect(lab.createdJobs()).toBe(0);
    });

    it("Lab seleccionado pero sin configurar: mismo tratamiento", async () => {
      vi.stubEnv("LAB_API_KEY", "");
      const before = await balanceOf(db, teamId);
      const ctx = await pendingImage();
      const error = await processImage(deps, ctx.job).catch((e: unknown) => e);
      expect(error).toMatchObject({ code: "not_configured" });
      await expectReleasedWithFixedMessage(error, ctx, before);
    });

    it("el costo del intento queda registrado como fallido y sin créditos", async () => {
      lab.imageFailures.push({ status: 503 });
      const { reservation, job } = await pendingImage();
      await processImage(deps, job).catch(() => undefined);
      const rows = await costRows(reservation.id);
      expect(rows.every((row) => row.outcome === "failed" && row.creditsHundredths === 0)).toBe(true);
    });
  });
});
