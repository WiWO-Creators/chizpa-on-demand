/** Costo estimado del proveedor: precios, unidades y registro idempotente (este último con Postgres real si hay `TEST_DATABASE_URL`). */
import { createDb, type Database, schema } from "@chizpa/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_PROVIDER_PRICING, estimateCostMicros, providerPricing, providerUnits, recordProviderCost, recordSupportCost } from "./provider-cost";

const base = { units: 1, inputTokens: 0, outputTokens: 0, model: null };

describe("estimateCostMicros", () => {
  it("cobra una imagen por unidad", () => {
    expect(estimateCostMicros({ ...base, operation: "chat_image", units: 2 })).toBe(80_000);
  });

  it("cobra el video por segundo", () => {
    expect(estimateCostMicros({ ...base, operation: "video_broll", units: 5 })).toBe(750_000);
  });

  it("cobra el texto por tokens, con el precio del modelo si existe", () => {
    const pricing = providerPricing({ PROVIDER_PRICING_JSON: '{"tokens":{"grok-4.3":{"inputPerMillionUsd":2,"outputPerMillionUsd":10}}}' });
    const usage = { ...base, operation: "email_concept", inputTokens: 1_000, outputTokens: 2_000 };
    expect(estimateCostMicros({ ...usage, model: "grok-4.3" }, pricing)).toBe(22_000);
    expect(estimateCostMicros({ ...usage, model: "otro" }, pricing)).toBe(9_000);
  });

  it("un precio exacto por operación manda sobre la categoría", () => {
    const pricing = providerPricing({ PROVIDER_PRICING_JSON: '{"unitUsd":{"video_broll":0.5}}' });
    expect(estimateCostMicros({ ...base, operation: "video_broll", units: 2 }, pricing)).toBe(1_000_000);
  });

  it("el costo real informado por un proveedor externo reemplaza el precio por unidad", () => {
    const pricing = providerPricing({ PROVIDER_PRICING_JSON: '{"unitUsd":{"chat_image":0.5}}' });
    expect(estimateCostMicros({ ...base, operation: "chat_image", units: 1, externalCostMicros: 8_750 }, pricing)).toBe(8_750);
    expect(estimateCostMicros({ ...base, operation: "chat_image", units: 1, externalCostMicros: 0 })).toBe(0);
  });

  it("no cobra unidades en operaciones de solo texto ni sin uso", () => {
    expect(estimateCostMicros({ ...base, operation: "blog_article", units: 3 })).toBe(0);
  });
});

describe("providerPricing", () => {
  it("usa los valores por defecto sin variable", () => {
    expect(providerPricing({})).toBe(DEFAULT_PROVIDER_PRICING);
  });

  it("rechaza JSON roto o precios inválidos", () => {
    expect(() => providerPricing({ PROVIDER_PRICING_JSON: "{no" })).toThrow(/JSON válido/);
    expect(() => providerPricing({ PROVIDER_PRICING_JSON: '{"imageUsd":-1}' })).toThrow(/inválidos/);
    expect(() => providerPricing({ PROVIDER_PRICING_JSON: '{"unitUsd":{"video_broll":"caro"}}' })).toThrow(/inválidos/);
  });
});

describe("providerUnits", () => {
  it("usa los segundos del video y 1 para el resto", () => {
    expect(providerUnits("video_broll", { durationSeconds: 10 })).toBe(10);
    expect(providerUnits("video_broll", null)).toBe(1);
    expect(providerUnits("video_image_to_video", { durationSeconds: 5 })).toBe(1);
    expect(providerUnits("chat_image", { durationSeconds: 5 })).toBe(1);
  });
});

describe("recordProviderCost: intentos fallidos (sin base)", () => {
  const record = { ...base, operation: "chat_image", reservationId: "res-1", teamId: "team-test", brandId: null, assetId: null, provider: "xai", creditsHundredths: 100 };

  /** Base falsa que registra el insert y si se pidió ignorar conflictos. */
  function fakeDb() {
    const calls: { values?: Record<string, unknown>; conflict?: boolean } = {};
    const chain = {
      values: (values: Record<string, unknown>) => {
        calls.values = values;
        return Object.assign(Promise.resolve(), { onConflictDoNothing: () => ((calls.conflict = true), Promise.resolve()) });
      },
    };
    return { calls, db: { insert: () => chain } as unknown as Database };
  }

  it("un fallo inserta fila `failed` sin créditos y sin ignorar conflictos", async () => {
    const { calls, db } = fakeDb();
    await recordProviderCost(db, { ...record, units: 0, inputTokens: 1_000, outputTokens: 0, model: null, outcome: "failed" });
    expect(calls.values).toMatchObject({ outcome: "failed", creditsHundredths: 0, units: 0, costMicros: 1_000 });
    expect(calls.conflict).toBeUndefined();
  });

  it("un éxito sigue siendo idempotente por reserva", async () => {
    const { calls, db } = fakeDb();
    await recordProviderCost(db, record);
    expect(calls.values).toMatchObject({ outcome: "succeeded", creditsHundredths: 100 });
    expect(calls.conflict).toBe(true);
  });
});

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("recordProviderCost", () => {
  let db: Database;
  const reservationId = crypto.randomUUID();

  beforeAll(() => {
    db = createDb(url, { max: 2 });
  });

  afterAll(async () => {
    await db.delete(schema.providerCosts).where(eq(schema.providerCosts.reservationId, reservationId));
    await db.$client.end();
  });

  it("guarda una sola fila por reserva aunque el job se repita", async () => {
    const record = { ...base, operation: "chat_image", reservationId, teamId: "team-test", brandId: null, assetId: null, provider: "xai", creditsHundredths: 100 };
    expect(await recordProviderCost(db, record)).toBe(40_000);
    await recordProviderCost(db, { ...record, units: 9 });
    const rows = await db.select().from(schema.providerCosts).where(eq(schema.providerCosts.reservationId, reservationId));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ costMicros: 40_000, creditsHundredths: 100, provider: "xai", units: 1 });
  });

  it("los intentos fallidos se acumulan y no bloquean el costo del éxito posterior", async () => {
    const id = crypto.randomUUID();
    const record = { ...base, operation: "chat_image", reservationId: id, teamId: "team-test", brandId: null, assetId: null, provider: "xai", creditsHundredths: 100 };
    await recordProviderCost(db, { ...record, units: 0, outcome: "failed" });
    await recordProviderCost(db, { ...record, units: 0, outcome: "failed" });
    await recordProviderCost(db, record);
    await recordProviderCost(db, record);
    const rows = await db.select().from(schema.providerCosts).where(eq(schema.providerCosts.reservationId, id));
    expect(rows.map((row) => row.outcome).sort()).toEqual(["failed", "failed", "succeeded"]);
    expect(rows.filter((row) => row.outcome === "failed").every((row) => row.creditsHundredths === 0)).toBe(true);
    await db.delete(schema.providerCosts).where(eq(schema.providerCosts.reservationId, id));
  });

  it("costo propio sin reserva: una fila por asset y operación, sin cobro al usuario", async () => {
    const assetId = crypto.randomUUID();
    const record = { ...base, operation: "image_review_regen", teamId: "team-test", brandId: crypto.randomUUID(), assetId, provider: "xai" };
    expect(await recordSupportCost(db, record)).toBe(40_000);
    await recordSupportCost(db, { ...record, units: 5 });
    await recordSupportCost(db, { ...record, operation: "review_image", units: 0, inputTokens: 1_000, outputTokens: 50 });
    const rows = await db.select().from(schema.providerCosts).where(eq(schema.providerCosts.assetId, assetId));
    expect(rows.map((row) => row.operation).sort()).toEqual(["image_review_regen", "review_image"]);
    expect(rows.every((row) => row.reservationId === null && row.creditsHundredths === 0)).toBe(true);
    await db.delete(schema.providerCosts).where(eq(schema.providerCosts.assetId, assetId));
  });
});
