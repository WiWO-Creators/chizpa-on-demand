/**
 * `POST /api/webhooks/lab`: firma, ventana de repetición, forma del evento, idempotencia
 * y alerta de cobros sin entrega. La parte de Postgres se omite sin `TEST_DATABASE_URL`.
 */
import { createHmac } from "node:crypto";
import { schema } from "@chizpa/db";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const dbUrl = process.env.TEST_DATABASE_URL;
const SECRET = "whsec_aaaaaaaa";
const NEXT_SECRET = "whsec_bbbbbbbb";
/** Configuración que devuelve el mock de `env()`. */
const config = vi.hoisted(() => ({ secret: "whsec_aaaaaaaa" as string | undefined }));
const captureError = vi.hoisted(() => vi.fn());

vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({ env: () => ({ LAB_WEBHOOK_SECRET: config.secret, LAB_WEBHOOK_TOLERANCE_SECONDS: "300" }) }));
vi.mock("@/lib/observability", () => ({ observability: () => ({ captureError }) }));
vi.mock("@/lib/db", async () => {
  const { createDb: create } = await import("@chizpa/db");
  return { db: process.env.TEST_DATABASE_URL ? create(process.env.TEST_DATABASE_URL, { max: 2 }) : {} };
});

const { POST } = await import("./route");
const { db } = await import("@/lib/db");

/** Firma como Lab: `t=<unix>,v1=<hmac>` con una firma por secreto. */
function signature(raw: string, secrets: string[], at = new Date()): string {
  const t = Math.floor(at.getTime() / 1000);
  return `t=${t},${secrets.map((secret) => `v1=${createHmac("sha256", secret).update(`${t}.${raw}`).digest("hex")}`).join(",")}`;
}

/** Entrega un evento firmado (o con la firma indicada) al webhook. */
function deliver(body: unknown, options: { header?: string | null; secrets?: string[]; at?: Date } = {}) {
  const raw = typeof body === "string" ? body : JSON.stringify(body);
  const header = options.header === undefined ? signature(raw, options.secrets ?? [SECRET], options.at) : options.header;
  const headers = new Headers({ "content-type": "application/json" });
  if (header) headers.set("lab-signature", header);
  return POST(new NextRequest("http://localhost/api/webhooks/lab", { method: "POST", body: raw, headers }));
}

const event = (extra: Record<string, unknown> = {}) => ({ eventId: `evt-${crypto.randomUUID()}`, event: "job.succeeded", jobId: "job_1", externalRef: crypto.randomUUID(), status: "succeeded", chargedMilli: 1200, ...extra });

describe("webhook de Lab: seguridad y forma", () => {
  beforeEach(() => {
    config.secret = SECRET;
    captureError.mockClear();
  });

  it("sin secreto configurado responde 503", async () => {
    config.secret = undefined;
    expect((await deliver(event())).status).toBe(503);
  });

  it("rechaza firma ausente, ajena, de otro cuerpo o mal formada con 400", async () => {
    const body = event();
    expect((await deliver(body, { header: null })).status).toBe(400);
    expect((await deliver(body, { secrets: ["whsec_otro"] })).status).toBe(400);
    expect((await deliver(body, { header: signature("{}", [SECRET]) })).status).toBe(400);
    expect((await deliver(body, { header: "zz" })).status).toBe(400);
  });

  it("rechaza un evento firmado fuera de la ventana de repetición", async () => {
    expect((await deliver(event(), { at: new Date(Date.now() - 10 * 60_000) })).status).toBe(400);
    expect((await deliver(event(), { at: new Date(Date.now() + 10 * 60_000) })).status).toBe(400);
  });

  it.each([
    ["JSON roto", "{no es json"],
    ["sin eventId", { event: "job.failed", jobId: "j" }],
    ["evento desconocido", { eventId: "e", event: "job.otro", jobId: "j" }],
  ])("un cuerpo firmado pero inválido (%s) responde 400", async (_name, body) => {
    expect((await deliver(body)).status).toBe(400);
  });
});

describe.skipIf(!dbUrl)("webhook de Lab: idempotencia y cobros sin entrega", () => {
  const ids: string[] = [];
  let assetId = "";
  let teamId = "";
  let brandId = "";

  beforeAll(async () => {
    teamId = `team-${crypto.randomUUID()}`;
    await db.insert(schema.organization).values({ id: teamId, name: "Lab webhook", slug: `lab-${teamId}` });
    const [brand] = await db.insert(schema.brands).values({ teamId, name: "Marca Lab" }).returning({ id: schema.brands.id });
    brandId = brand!.id;
    const [asset] = await db.insert(schema.creativeAssets).values({ brandId, teamId, assetType: "image", status: "ready" }).returning({ id: schema.creativeAssets.id });
    assetId = asset!.id;
  });

  afterAll(async () => {
    if (ids.length) await Promise.all(ids.map((id) => db.delete(schema.webhookEvents).where(eq(schema.webhookEvents.id, id))));
    await db.delete(schema.organization).where(eq(schema.organization.id, teamId));
  });

  beforeEach(() => {
    config.secret = SECRET;
    captureError.mockClear();
  });

  it("acepta la firma del secreto nuevo durante la rotación", async () => {
    config.secret = `${SECRET}, ${NEXT_SECRET}`;
    const body = event({ chargedMilli: 0 });
    ids.push(`lab:${body.eventId}`);
    expect((await deliver(body, { secrets: [NEXT_SECRET] })).status).toBe(200);
  });

  it("un reintento del mismo evento no repite efectos", async () => {
    const body = event({ externalRef: crypto.randomUUID() });
    ids.push(`lab:${body.eventId}`);
    const first = await deliver(body);
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ received: true });
    expect(captureError).toHaveBeenCalledTimes(1);
    const repeat = await deliver(body);
    expect(await repeat.json()).toEqual({ received: true, duplicate: true });
    expect(captureError).toHaveBeenCalledTimes(1);
  });

  it("un cobro con asset entregado no genera alerta", async () => {
    const body = event({ externalRef: assetId });
    ids.push(`lab:${body.eventId}`);
    expect((await deliver(body)).status).toBe(200);
    expect(captureError).not.toHaveBeenCalled();
  });

  it("un cobro con asset fallido o inexistente alerta con los datos del job", async () => {
    await db.update(schema.creativeAssets).set({ status: "failed" }).where(eq(schema.creativeAssets.id, assetId));
    const failed = event({ externalRef: assetId, jobId: "job_fail" });
    ids.push(`lab:${failed.eventId}`);
    expect((await deliver(failed)).status).toBe(200);
    expect(captureError).toHaveBeenCalledWith(expect.any(Error), expect.objectContaining({ jobId: "job_fail", assetStatus: "failed", chargedMilli: 1200 }));
    await db.update(schema.creativeAssets).set({ status: "ready" }).where(eq(schema.creativeAssets.id, assetId));
  });

  it("eventos sin cobro o que no son de éxito no alertan", async () => {
    for (const extra of [{ chargedMilli: 0 }, { event: "job.failed", status: "failed" }]) {
      const body = event(extra);
      ids.push(`lab:${body.eventId}`);
      expect((await deliver(body)).status).toBe(200);
    }
    expect(captureError).not.toHaveBeenCalled();
  });

  it("un externalRef que no es un uuid se trata como cobro sin entrega, sin romper", async () => {
    const body = event({ externalRef: "no-uuid" });
    ids.push(`lab:${body.eventId}`);
    expect((await deliver(body)).status).toBe(200);
    expect(captureError).toHaveBeenCalledWith(expect.any(Error), expect.objectContaining({ assetStatus: "missing" }));
  });
});
