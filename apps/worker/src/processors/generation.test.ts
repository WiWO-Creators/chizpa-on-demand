/**
 * Integración del ciclo de generación contra Postgres real, con almacenamiento
 * y Redis falsos y el proveedor `fake`. Se omite sin `TEST_DATABASE_URL`.
 */
import { aiConfig } from "@chizpa/ai";
import { balanceOf, grant, reconcile, reserve } from "@chizpa/credits";
import { createDb, schema, type Database } from "@chizpa/db";
import type { WidgetPayload } from "@chizpa/shared";
import type { Storage } from "@chizpa/storage";
import { appendItem } from "@chizpa/threads";
import { eq } from "drizzle-orm";
import type { Redis } from "ioredis";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { WorkerDeps } from "../deps";
import { failGeneration } from "./generation";
import { processImage } from "./image";
import { processText } from "./text";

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
    await grant(db, { teamId, source: "topup", amountHundredths: 1_000, ref: "worker-test" });
    const storage = {
      ensureBucket: async () => undefined,
      put: async (key: string, body: Uint8Array | string) => void files.set(key, body),
      get: async (key: string) => files.get(key) as Uint8Array,
      url: async (key: string) => `https://cdn.test/${key}`,
    } satisfies Storage;
    const publisher = { publish: async (channel: string, message: string) => published.push(`${channel} ${message}`) } as unknown as Redis;
    deps = { db, publisher, storage, ai: aiConfig({ AI_PROVIDER: "fake" }), log: pino({ level: "silent" }) };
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

  it("email: guarda el contenido con el título", async () => {
    const { asset, job } = await pendingAsset("email");
    await processText(deps, { ...job, kind: "email", request: "Bienvenida a nuevos clientes" });
    const [email] = await db.select().from(schema.emailAssets).where(eq(schema.emailAssets.assetId, asset.id));
    expect(email?.subject).toContain("Café Test");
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
