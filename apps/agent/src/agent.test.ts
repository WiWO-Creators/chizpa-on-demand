/**
 * Integración del agente contra Postgres y Redis reales con el modelo falso.
 * Las colas son falsas: simulan al worker marcando los assets como listos.
 * Se omite sin `TEST_DATABASE_URL` y `TEST_REDIS_URL`.
 */
import { agentModels, aiConfig, fakeImage } from "@chizpa/ai";
import { balanceOf, grant } from "@chizpa/credits";
import { createDb, schema, type Database } from "@chizpa/db";
import { createFakeAdLibrary, createFakeSocialProvider, type PostAnalyticsQuery, type SocialProvider } from "@chizpa/integrations";
import type { Queues } from "@chizpa/jobs";
import { listSocialAccounts, saveSeoAutomations, selectAdAccount, upsertAdsConnection, upsertSocialAccount } from "@chizpa/publishing";
import { createSafeFetcher } from "@chizpa/scrape";
import type { Storage } from "@chizpa/storage";
import { AGENT_TOKEN_AUDIENCE, type AgentEvent, createSseParser, type ThreadItem } from "@chizpa/shared";
import { updateAssetInWidget } from "@chizpa/threads";
import { and, eq, inArray } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { Redis } from "ioredis";
import { SignJWT } from "jose";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadBrandContext, systemPrompt, threadFirstChatPillar } from "./agent/prompt";
import type { AgentDeps } from "./deps";
import { EventHub } from "./hub";
import { acquireThreadLock } from "./lock";
import { runSeoAutomations } from "./seo-automations";
import { buildServer } from "./server";

const dbUrl = process.env.TEST_DATABASE_URL;
const redisUrl = process.env.TEST_REDIS_URL;
const SECRET = "test-secret-test-secret-test-secret-123";

describe.skipIf(!dbUrl || !redisUrl)("agente", () => {
  let db: Database;
  let redis: Redis;
  let app: FastifyInstance;
  const hub = new EventHub();
  const jobs: { name: string; data: Record<string, unknown>; jobId?: string }[] = [];
  const userId = `user-${crypto.randomUUID()}`;
  /** Miembro sin permisos de administración del mismo equipo. */
  const memberId = `member-${crypto.randomUUID()}`;
  const teamId = crypto.randomUUID();
  const poorTeamId = crypto.randomUUID();
  let brandId: string;
  let poorBrandId: string;
  let agentDeps: AgentDeps;

  /** Simula al worker: deja el asset listo y avisa al hub. */
  function fakeQueue(name: string) {
    return {
      add: async (_job: string, data: Record<string, unknown>, options?: { jobId?: string }) => {
        jobs.push({ name, data, jobId: options?.jobId });
        // Una slide cierra el carrusel completo, como hace el worker con la última.
        const carousel = data.carousel as { assetId: string; itemId: string } | undefined;
        const itemId = (carousel?.itemId ?? data.itemId) as string;
        const assetId = carousel?.assetId ?? (data.assetId as string);
        // Fuera de un hilo (p. ej. artículos SEO) no hay widget que actualizar.
        if (!itemId) return;
        const type = carousel ? "carousel" : name === "text" ? "email" : (name as "image" | "video");
        setTimeout(async () => {
          const item = await updateAssetInWidget(db, itemId, { id: assetId, type, status: "ready", url: "https://cdn.test/a.png" });
          if (item) hub.emit(data.threadId as string, { event: "thread.item.replaced", data: { item } });
        }, 20);
      },
    };
  }

  /** Cola de exports: guarda los jobs y los da por completados al leerlos. */
  const exportJobs = new Map<string, { data: { brandId: string } }>();
  const exportQueue = {
    add: async (_job: string, data: { brandId: string }, options: { jobId: string }) => void exportJobs.set(options.jobId, { data }),
    getJob: async (id: string) => {
      const job = exportJobs.get(id);
      return job && { ...job, getState: async () => "completed", returnvalue: { key: `brands/${job.data.brandId}/exports/${id}.zip`, files: 2 } };
    },
  };
  const stored = new Set<string>();
  const storage = {
    downloadUrl: async (key: string, fileName: string) => `https://cdn.test/${key}?name=${fileName}`,
    url: async (key: string) => `https://cdn.test/${key}`,
    put: async (key: string) => void stored.add(key),
  };
  const researchJobs: unknown[] = [];
  const researchQueue = { add: async (_job: string, data: unknown) => void researchJobs.push(data) };
  const adsJobs: unknown[] = [];
  const adsQueue = { add: async (_job: string, data: unknown) => void adsJobs.push(data) };

  const photo = fakeImage({ prompt: "foto", aspectRatio: "4:5" });
  /** Sitio local con una página de producto y su imagen. */
  const siteServer = createServer((req, res) => {
    if (req.url === "/latte") {
      const ld = JSON.stringify({ "@type": "Product", name: "Latte", image: "/latte.png", offers: { price: "3500", priceCurrency: "CLP" } });
      return res.writeHead(200, { "content-type": "text/html" }).end(`<html><head><script type="application/ld+json">${ld}</script></head><body></body></html>`);
    }
    if (req.url === "/latte.png") return res.writeHead(200, { "content-type": "image/png" }).end(Buffer.from("89504e470d0a1a0a", "hex"));
    if (req.url === "/foto.png") return void photo.then((image) => res.writeHead(200, { "content-type": "image/png" }).end(image.bytes));
    res.writeHead(404).end();
  });
  let site: string;
  let strictApp: FastifyInstance;
  /** Proveedor social de demo que registra las consultas de analytics. */
  const analyticsQueries: PostAnalyticsQuery[] = [];
  const social: SocialProvider = {
    ...createFakeSocialProvider(),
    postAnalytics: async (query) => {
      analyticsQueries.push(query);
      return [{ externalPostId: "p1", platform: "instagram", publishedAt: "2026-11-01T12:00:00Z", url: null, metrics: { likes: 12 } }];
    },
  };
  const fetcher = createSafeFetcher({ allowHosts: ["127.0.0.1"] });

  async function token(brand: string, team: string, sub = userId, extra: Record<string, unknown> = {}): Promise<string> {
    const jwt = await new SignJWT({ teamId: team, brandId: brand, ...extra })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(sub)
      .setAudience(AGENT_TOKEN_AUDIENCE)
      .setExpirationTime("5m")
      .sign(new TextEncoder().encode(SECRET));
    return `Bearer ${jwt}`;
  }

  /** Hace un POST que responde SSE y devuelve los eventos. */
  async function post(path: string, body: unknown, auth: string, server = app) {
    const response = await server.inject({ method: "POST", url: path, payload: body as object, headers: { authorization: auth } });
    const events: AgentEvent[] = response.headers["content-type"]?.toString().startsWith("text/event-stream") ? createSseParser()(response.body + "\n\n") : [];
    return { status: response.statusCode, events, json: () => response.json() };
  }

  const ofType = (events: AgentEvent[], name: AgentEvent["event"]) => events.filter((event) => event.event === name);
  const items = (events: AgentEvent[]) => events.flatMap((event) => ("item" in event.data ? [event.data.item as ThreadItem] : []));

  beforeAll(async () => {
    db = createDb(dbUrl, { max: 5 });
    redis = new Redis(redisUrl!, { maxRetriesPerRequest: null });
    await db.insert(schema.user).values([
      { id: userId, name: "Agente", email: `${userId}@test.chizpa.dev` },
      { id: memberId, name: "Miembro", email: `${memberId}@test.chizpa.dev` },
    ]);
    for (const [id, name] of [[teamId, "Agente"], [poorTeamId, "Sin saldo"]] as const) {
      await db.insert(schema.organization).values({ id, name, slug: `agent-${id}` });
      await db.insert(schema.member).values({ id: crypto.randomUUID(), organizationId: id, userId, role: "owner" });
    }
    await db.insert(schema.member).values({ id: crypto.randomUUID(), organizationId: teamId, userId: memberId, role: "member" });
    [{ id: brandId }] = await db.insert(schema.brands).values({ teamId, name: "Café Test" }).returning({ id: schema.brands.id }) as [{ id: string }];
    [{ id: poorBrandId }] = await db.insert(schema.brands).values({ teamId: poorTeamId, name: "Pobre" }).returning({ id: schema.brands.id }) as [{ id: string }];
    await grant(db, { teamId, source: "topup", amountHundredths: 10_000, ref: `agent-test-${teamId}` });
    await new Promise<void>((resolve) => siteServer.listen(0, "127.0.0.1", resolve));
    site = `http://127.0.0.1:${(siteServer.address() as AddressInfo).port}`;
    const queues = { image: fakeQueue("image"), text: fakeQueue("text"), video: fakeQueue("video"), maintenance: fakeQueue("maintenance"), export: exportQueue, research: researchQueue, ads: adsQueue } as unknown as Queues;
    const ai = aiConfig({ AI_PROVIDER: "fake" });
    const deps = { db, redis, queues, storage: storage as unknown as Storage, hub, fetcher, models: agentModels(ai), ai, runs: new Map(), social, adLibrary: createFakeAdLibrary(), spendApprovalHundredths: 100_000, messageLimits: { perUserPerMinute: 1_000, perTeamPerMinute: 1_000 } };
    const options = { appUrl: "http://localhost:3000", jwtSecret: SECRET, logLevel: process.env.TEST_LOG_LEVEL ?? "silent" };
    app = await buildServer(deps, options);
    agentDeps = { ...deps, log: app.log };
    // Mismo agente con umbral cero: todo gasto pide aprobación.
    strictApp = await buildServer({ ...deps, spendApprovalHundredths: 0 }, options);
  });

  afterAll(async () => {
    await app.close();
    await strictApp.close();
    await fetcher.close();
    await new Promise<void>((resolve) => siteServer.close(() => resolve()));
    await redis.del(`research-lock:${brandId}`);
    await db.delete(schema.organization).where(eq(schema.organization.id, teamId));
    await db.delete(schema.organization).where(eq(schema.organization.id, poorTeamId));
    await db.delete(schema.user).where(inArray(schema.user.id, [userId, memberId]));
    redis.disconnect();
    await db.$client.end();
  });

  it("crea un hilo, responde en streaming y cobra el mensaje", async () => {
    const before = await balanceOf(db, teamId);
    const { status, events } = await post(`/v1/brands/${brandId}/threads`, { text: "Hola, ¿qué puedes hacer?", attachments: [] }, await token(brandId, teamId));
    expect(status).toBe(200);
    expect(events[0]?.event).toBe("thread.created");
    expect(ofType(events, "thread.item.delta").length).toBeGreaterThan(1);
    const assistant = ofType(events, "thread.item.done").map((event) => (event.data as { item: ThreadItem }).item).find((item) => item.type === "assistant_message");
    expect(assistant?.payload).toMatchObject({ text: expect.stringContaining("Hola") });
    expect(events.at(-1)).toMatchObject({ event: "done", data: { status: "idle" } });
    const after = await balanceOf(db, teamId);
    expect(before.availableHundredths - after.availableHundredths).toBe(100);
  });

  it("el primer chat tras el onboarding guarda su pilar y suma el brief al prompt", async () => {
    const created = await post(
      `/v1/brands/${brandId}/threads`,
      { text: "Ayúdame a crear mi primer email de marketing", attachments: [], firstChatPillar: "emails" },
      await token(brandId, teamId),
    );
    const threadId = (created.events[0]!.data as { thread: { id: string } }).thread.id;
    const [thread] = await db.select({ origin: schema.threads.origin }).from(schema.threads).where(eq(schema.threads.id, threadId));
    expect(thread?.origin).toBe("onboarding:emails");
    expect(await threadFirstChatPillar(db, threadId)).toBe("emails");
    const brand = await loadBrandContext(db, brandId);
    const prompt = await systemPrompt(db, brand, { firstChatPillar: "emails" });
    expect(prompt).toContain("Primer chat guiado");
    expect(prompt).toContain("primer email de marketing");
    expect(await systemPrompt(db, brand)).not.toContain("Primer chat guiado");
    const invalid = await post(`/v1/brands/${brandId}/threads`, { text: "Hola", attachments: [], firstChatPillar: "tv" }, await token(brandId, teamId));
    expect(invalid.status).toBe(422);
  });

  it("genera imágenes: reserva por asset, encola y cierra al asentarse", async () => {
    const auth = await token(brandId, teamId);
    const created = await post(`/v1/brands/${brandId}/threads`, { text: "Crea 2 imágenes de un latte", attachments: [] }, auth);
    const threadId = (created.events[0]!.data as { thread: { id: string } }).thread.id;
    const widgets = items(created.events).filter((item) => item.type === "widget");
    const settled = widgets.at(-1);
    expect(settled).toMatchObject({ status: "done", payload: { widget: { kind: "asset.preview" } } });
    expect(jobs.filter((job) => job.data.threadId === threadId).map((job) => job.jobId)).toEqual([expect.stringMatching(/^asset-/), expect.stringMatching(/^asset-/)]);
    const reservations = await db.select().from(schema.creditReservations).where(eq(schema.creditReservations.teamId, teamId));
    expect(reservations.filter((r) => r.operation === "chat_image")).toHaveLength(2);
    expect(items(created.events).some((item) => item.type === "task" && item.payload.statusIndicator === "complete")).toBe(true);
  });

  it("genera un video: cobra por segundo y encola en la cola de video", async () => {
    const auth = await token(brandId, teamId);
    const created = await post(`/v1/brands/${brandId}/threads`, { text: "Crea un video 16:9 de 10 segundos de un latte", attachments: [] }, auth);
    const threadId = (created.events[0]!.data as { thread: { id: string } }).thread.id;
    const [job] = jobs.filter((entry) => entry.data.threadId === threadId);
    expect(job).toMatchObject({ name: "video", data: { kind: "generate", aspectRatio: "16:9", durationSeconds: 10, imageAssetId: null } });
    const [reservation] = await db.select().from(schema.creditReservations).where(eq(schema.creditReservations.id, job!.data.reservationId as string));
    expect(reservation).toMatchObject({ operation: "video_broll", amountHundredths: 1_000 });
  });

  it("carrusel: cobra solo las slides nuevas y las encola ocultas de la Library", async () => {
    const auth = await token(brandId, teamId);
    const created = await post(`/v1/brands/${brandId}/threads`, { text: "Crea un carrusel sobre el menú de otoño", attachments: [] }, auth);
    const threadId = (created.events[0]!.data as { thread: { id: string } }).thread.id;
    const slideJobs = jobs.filter((entry) => (entry.data.carousel as { threadId?: string } | undefined)?.threadId === threadId);
    expect(slideJobs).toHaveLength(3);
    expect(slideJobs.every((entry) => entry.name === "image" && entry.data.itemId === null)).toBe(true);
    const carouselId = (slideJobs[0]!.data.carousel as { assetId: string }).assetId;
    const slides = await db.select().from(schema.carouselSlides).where(eq(schema.carouselSlides.assetId, carouselId));
    expect(slides.map((slide) => slide.position).sort()).toEqual([0, 1, 2]);
    const hidden = await db.select().from(schema.creativeAssets).where(inArray(schema.creativeAssets.id, slides.map((slide) => slide.imageAssetId)));
    expect(hidden.every((asset) => !asset.isLibraryVisible)).toBe(true);

    const reused = await db.insert(schema.creativeAssets).values([0, 1].map(() => ({ brandId, teamId, assetType: "image" as const, status: "ready" as const, fileKey: "r.png", thumbKey: "r.webp" }))).returning();
    const before = await balanceOf(db, teamId);
    const again = await post(`/v1/brands/${brandId}/threads`, { text: `Arma un carrusel con ${reused.map((a) => a.id).join(" ")}`, attachments: [] }, auth);
    const preview = items(again.events).find((item) => item.type === "widget");
    expect(preview?.payload).toMatchObject({ widget: { kind: "asset.preview", assets: [{ type: "carousel", status: "ready" }] } });
    expect(before.availableHundredths - (await balanceOf(db, teamId)).availableHundredths).toBe(100);
  });

  it("AI UGC: encola el actor y el guion y cobra por segundo, con producto en mano si hay imagen", async () => {
    const auth = await token(brandId, teamId);
    const [product] = await db.insert(schema.creativeAssets).values({ brandId, teamId, assetType: "image", status: "ready", fileKey: "p.png" }).returning();
    await post(`/v1/brands/${brandId}/threads`, { text: `Video UGC con ${product!.id} que diga "Mi café favorito"`, attachments: [] }, auth);
    const job = jobs.find((entry) => entry.data.productAssetId === product!.id);
    expect(job?.data).toMatchObject({ kind: "ugc", actorId: "sofia", script: "Mi café favorito", aspectRatio: "9:16", durationSeconds: 8 });
    const [reservation] = await db.select().from(schema.creditReservations).where(eq(schema.creditReservations.ref, `asset:${job!.data.assetId as string}`));
    expect(reservation).toMatchObject({ operation: "video_speaking_ai_ugc_holding_product", amountHundredths: 1_200 });
    const [asset] = await db.select().from(schema.creativeAssets).where(eq(schema.creativeAssets.id, job!.data.assetId as string));
    expect(asset).toMatchObject({ generationMethod: "ugc", title: "Mi café favorito" });
  });

  it("traduce imágenes y videos de la marca con el cobro de cada operación", async () => {
    const auth = await token(brandId, teamId);
    const [image, video] = await db
      .insert(schema.creativeAssets)
      .values([
        { brandId, teamId, assetType: "image" as const, status: "ready" as const, aspectRatio: "4:5", fileKey: "t.png" },
        { brandId, teamId, assetType: "video" as const, status: "ready" as const, aspectRatio: "9:16", fileKey: "t.mp4", durationMs: 7_200 },
      ])
      .returning();

    await post(`/v1/brands/${brandId}/threads`, { text: `Traduce ${image!.id} al portugués`, attachments: [] }, auth);
    const imageJob = jobs.find((entry) => (entry.data.referenceAssetIds as string[] | undefined)?.includes(image!.id));
    expect(imageJob?.data).toMatchObject({ aspectRatio: "4:5", referenceAssetIds: [image!.id] });
    const [translated] = await db.select().from(schema.creativeAssets).where(eq(schema.creativeAssets.id, imageJob!.data.assetId as string));
    expect(translated).toMatchObject({ generationMethod: "translate", generationParams: { sourceAssetId: image!.id, language: "pt" } });

    await post(`/v1/brands/${brandId}/threads`, { text: `Translate ${video!.id} to English`, attachments: [] }, auth);
    const videoJob = jobs.find((entry) => entry.data.sourceAssetId === video!.id);
    expect(videoJob?.data).toMatchObject({ kind: "translate", language: "en" });
    const [reservation] = await db.select().from(schema.creditReservations).where(eq(schema.creditReservations.ref, `asset:${videoJob!.data.assetId as string}`));
    expect(reservation).toMatchObject({ operation: "video_translate", amountHundredths: 1_336 });

    const [carousel] = await db.insert(schema.creativeAssets).values({ brandId, teamId, assetType: "carousel", status: "ready" }).returning();
    const refused = await post(`/v1/brands/${brandId}/threads`, { text: `Traduce ${carousel!.id} al inglés`, attachments: [] }, auth);
    expect(items(refused.events).some((item) => item.type === "widget")).toBe(false);
  });

  it("subtitula videos de la marca y anima la transición entre dos frames", async () => {
    const auth = await token(brandId, teamId);
    const [video, first, last] = await db
      .insert(schema.creativeAssets)
      .values([
        { brandId, teamId, assetType: "video" as const, status: "ready" as const, aspectRatio: "9:16", fileKey: "c.mp4", durationMs: 5_000, title: "Latte" },
        { brandId, teamId, assetType: "image" as const, status: "ready" as const, fileKey: "f.png" },
        { brandId, teamId, assetType: "image" as const, status: "ready" as const, fileKey: "l.png" },
      ])
      .returning();

    await post(`/v1/brands/${brandId}/threads`, { text: `Agrega subtítulos en inglés al video ${video!.id}`, attachments: [] }, auth);
    const captionsJob = jobs.find((entry) => entry.data.kind === "captions" && entry.data.sourceAssetId === video!.id);
    expect(captionsJob?.data).toMatchObject({ language: "en" });
    const [captioned] = await db.select().from(schema.creativeAssets).where(eq(schema.creativeAssets.id, captionsJob!.data.assetId as string));
    expect(captioned).toMatchObject({ generationMethod: "captions", title: "Latte (subtítulos)", aspectRatio: "9:16" });
    const [reservation] = await db.select().from(schema.creditReservations).where(eq(schema.creditReservations.ref, `asset:${captioned!.id}`));
    expect(reservation).toMatchObject({ operation: "video_add_subtitles", amountHundredths: 100 });

    await post(`/v1/brands/${brandId}/threads`, { text: `Crea un video de transición entre ${first!.id} y ${last!.id}`, attachments: [] }, auth);
    const framesJob = jobs.find((entry) => entry.data.lastImageAssetId === last!.id);
    expect(framesJob?.data).toMatchObject({ kind: "generate", imageAssetId: first!.id });
    const [frames] = await db.select().from(schema.creativeAssets).where(eq(schema.creativeAssets.id, framesJob!.data.assetId as string));
    expect(frames).toMatchObject({ generationMethod: "first_last_frame" });

    const refused = await post(`/v1/brands/${brandId}/threads`, { text: `Agrega subtítulos al video ${first!.id}`, attachments: [] }, auth);
    expect(items(refused.events).some((item) => item.type === "widget")).toBe(false);
  });

  it("revisa un email de la marca por prompt y solo acepta emails", async () => {
    const auth = await token(brandId, teamId);
    const [email, image] = await db
      .insert(schema.creativeAssets)
      .values([
        { brandId, teamId, assetType: "email" as const, status: "ready" as const, title: "Novedades de otoño" },
        { brandId, teamId, assetType: "image" as const, status: "ready" as const, fileKey: "e.png" },
      ])
      .returning();

    await post(`/v1/brands/${brandId}/threads`, { text: `Revisa el email ${email!.id}: acorta el titular`, attachments: [] }, auth);
    const job = jobs.find((entry) => (entry.data.revision as { sourceAssetId?: string } | null | undefined)?.sourceAssetId === email!.id);
    expect(job).toMatchObject({ name: "text", data: { kind: "email", request: "acorta el titular", revision: { instructions: "acorta el titular" } } });
    const [revised] = await db.select().from(schema.creativeAssets).where(eq(schema.creativeAssets.id, job!.data.assetId as string));
    expect(revised).toMatchObject({ assetType: "email", generationMethod: "revision", title: "Novedades de otoño", generationParams: { sourceAssetId: email!.id } });
    const [reservation] = await db.select().from(schema.creditReservations).where(eq(schema.creditReservations.ref, `asset:${revised!.id}`));
    expect(reservation?.operation).toBe("email_concept");

    const refused = await post(`/v1/brands/${brandId}/threads`, { text: `Revisa el email ${image!.id}: cambia el color`, attachments: [] }, auth);
    expect(items(refused.events).some((item) => item.type === "widget")).toBe(false);
  });

  it("lee una URL y guarda su imagen como referencia lista", async () => {
    const auth = await token(brandId, teamId);
    const read = await post(`/v1/brands/${brandId}/threads`, { text: `Crea un post desde ${site}/latte`, attachments: [] }, auth);
    expect(items(read.events).some((item) => item.type === "task" && item.payload.title === "read_url" && item.payload.statusIndicator === "complete")).toBe(true);

    const saved = await post(`/v1/brands/${brandId}/threads`, { text: `Guarda esta imagen ${site}/foto.png`, attachments: [] }, auth);
    const threadId = (saved.events[0]!.data as { thread: { id: string } }).thread.id;
    const [asset] = await db.select().from(schema.creativeAssets).where(eq(schema.creativeAssets.sourceThreadId, threadId));
    expect(asset).toMatchObject({ assetType: "image", status: "ready", generationMethod: "url", mime: "image/png", width: 819, height: 1024 });
    expect(stored.has(asset!.fileKey!) && stored.has(asset!.thumbKey!)).toBe(true);

    const broken = await post(`/v1/brands/${brandId}/threads`, { text: `Guarda esta imagen ${site}/latte.png`, attachments: [] }, auth);
    const brokenThread = (broken.events[0]!.data as { thread: { id: string } }).thread.id;
    expect(await db.select().from(schema.creativeAssets).where(eq(schema.creativeAssets.sourceThreadId, brokenThread))).toHaveLength(0);
  });

  it("sin créditos muestra el widget de recarga y no ejecuta el modelo", async () => {
    const { events } = await post(`/v1/brands/${poorBrandId}/threads`, { text: "Hola", attachments: [] }, await token(poorBrandId, poorTeamId));
    expect(items(events).find((item) => item.type === "widget")?.payload).toMatchObject({ widget: { kind: "topup" } });
    expect(items(events).some((item) => item.type === "assistant_message")).toBe(false);
  });

  it("pregunta al usuario y continúa con la respuesta", async () => {
    const auth = await token(brandId, teamId);
    const created = await post(`/v1/brands/${brandId}/threads`, { text: "Pregúntame el formato", attachments: [] }, auth);
    const threadId = (created.events[0]!.data as { thread: { id: string } }).thread.id;
    const question = items(created.events).find((item) => item.type === "structured_input");
    expect(created.events.at(-1)).toMatchObject({ data: { status: "awaiting_input" } });
    const answered = await post(`/v1/threads/${threadId}/structured-input`, { itemId: question!.id, answers: { values: ["Historia"], skipped: false } }, auth);
    expect(items(answered.events).find((item) => item.id === question!.id)?.status).toBe("done");
    expect(answered.events.at(-1)).toMatchObject({ data: { status: "idle" } });
    const again = await post(`/v1/threads/${threadId}/structured-input`, { itemId: question!.id, answers: { values: ["Post"], skipped: false } }, auth);
    expect(again.status).toBe(409);
  });

  it("pide adjuntos y recibe solo los assets listos de la marca", async () => {
    const auth = await token(brandId, teamId);
    const asked = await post(`/v1/brands/${brandId}/threads`, { text: "Pídeme fotos del producto", attachments: [] }, auth);
    const threadId = (asked.events[0]!.data as { thread: { id: string } }).thread.id;
    expect(items(asked.events).find((item) => item.type === "widget")?.payload).toMatchObject({ widget: { kind: "assets.request", assetType: "image", max: 3 } });
    expect(asked.events.at(-1)).toMatchObject({ data: { status: "idle" } });

    const [photo, pending, other] = await db
      .insert(schema.creativeAssets)
      .values([
        { brandId, teamId, assetType: "image" as const, status: "ready" as const, title: "Latte", fileKey: "p.png" },
        { brandId, teamId, assetType: "image" as const, status: "processing" as const },
        { brandId: poorBrandId, teamId: poorTeamId, assetType: "image" as const, status: "ready" as const, fileKey: "o.png" },
      ])
      .returning();
    const attachments = [photo!, pending!, other!, photo!].map((asset) => ({ kind: "asset", id: asset.id }));
    const sent = await post(`/v1/threads/${threadId}/messages`, { text: "Crea una imagen con esto", attachments }, auth);
    const message = items(sent.events).find((item) => item.type === "user_message");
    expect(message?.payload).toMatchObject({ attachments: [{ kind: "asset", id: photo!.id, assetType: "image", title: "Latte" }] });
    const job = jobs.find((entry) => (entry.data.referenceAssetIds as string[] | undefined)?.includes(photo!.id));
    expect(job?.data.referenceAssetIds).toEqual([photo!.id]);
  });

  it("guarda una memoria de marca con su ámbito", async () => {
    const auth = await token(brandId, teamId);
    await post(`/v1/brands/${brandId}/threads`, { text: "Recuerda que en newsletters llamamos miembros a los suscriptores", attachments: [] }, auth);
    const rows = await db.select().from(schema.brandMemories).where(eq(schema.brandMemories.brandId, brandId));
    expect(rows).toEqual([expect.objectContaining({ scope: "newsletter", content: "en newsletters llamamos miembros a los suscriptores" })]);
    const { events } = await post(`/v1/brands/${brandId}/threads`, { text: "Hola", attachments: [] }, auth);
    expect(events.at(-1)).toMatchObject({ data: { status: "idle" } });
  });

  it("rechaza un segundo turno simultáneo, tokens inválidos y otras marcas", async () => {
    const auth = await token(brandId, teamId);
    const created = await post(`/v1/brands/${brandId}/threads`, { text: "Hola", attachments: [] }, auth);
    const threadId = (created.events[0]!.data as { thread: { id: string } }).thread.id;
    const lock = await acquireThreadLock(redis, threadId);
    expect((await post(`/v1/threads/${threadId}/messages`, { text: "Otra", attachments: [] }, auth)).status).toBe(409);
    await lock!.release();

    expect((await post(`/v1/threads/${threadId}/messages`, { text: "x", attachments: [] }, "Bearer nope")).status).toBe(401);
    expect((await post(`/v1/threads/${threadId}/messages`, { text: "x", attachments: [] }, await token(poorBrandId, poorTeamId))).status).toBe(404);
    expect((await post(`/v1/brands/${brandId}/threads`, { text: "x", attachments: [] }, await token(brandId, poorTeamId))).status).toBe(403);
    expect((await post(`/v1/threads/${threadId}/messages`, { text: "", attachments: [] }, auth)).status).toBe(422);
  });

  it("encola un export ZIP y entrega la descarga solo a la marca dueña", async () => {
    const auth = await token(brandId, teamId);
    const created = await app.inject({ method: "POST", url: `/v1/brands/${brandId}/exports`, payload: { assetIds: [crypto.randomUUID()] }, headers: { authorization: auth } });
    expect(created.statusCode).toBe(202);
    const { exportId } = created.json() as { exportId: string };
    const status = await app.inject({ method: "GET", url: `/v1/exports/${exportId}`, headers: { authorization: auth } });
    expect(status.json()).toMatchObject({ status: "ready", files: 2 });
    expect(status.json().downloadUrl).toContain(`exports/${exportId}.zip`);
    const other = await app.inject({ method: "GET", url: `/v1/exports/${exportId}`, headers: { authorization: await token(poorBrandId, poorTeamId) } });
    expect(other.statusCode).toBe(404);
    const empty = await app.inject({ method: "POST", url: `/v1/brands/${brandId}/exports`, payload: { assetIds: [] }, headers: { authorization: auth } });
    expect(empty.statusCode).toBe(422);
  });

  it("research: encola una sola vez, guarda la URL y rechaza sitios privados", async () => {
    const auth = await token(brandId, teamId);
    const research = (payload: object) => app.inject({ method: "POST", url: `/v1/brands/${brandId}/research`, payload, headers: { authorization: auth } });
    expect((await research({})).statusCode).toBe(422);
    expect((await research({ url: "http://169.254.169.254/latest" })).statusCode).toBe(422);

    const first = await research({ url: "https://cafe.example/" });
    expect(first.statusCode).toBe(202);
    expect((await research({})).statusCode).toBe(202);
    expect(researchJobs).toEqual([{ brandId, url: "https://cafe.example/" }]);
    const [brand] = await db.select().from(schema.brands).where(eq(schema.brands.id, brandId));
    expect(brand).toMatchObject({ websiteUrl: "https://cafe.example/", researchStatus: "running" });

    await db.update(schema.brands).set({ researchStatus: "failed" }).where(eq(schema.brands.id, brandId));
    expect((await research({})).statusCode).toBe(202);
    expect(researchJobs).toHaveLength(2);
  });

  it("importa un producto por URL con su imagen en el bucket", async () => {
    const auth = await token(brandId, teamId);
    const imported = await app.inject({ method: "POST", url: `/v1/brands/${brandId}/products/import`, payload: { url: `${site}/latte` }, headers: { authorization: auth } });
    expect(imported.statusCode).toBe(200);
    const { product } = imported.json() as { product: { title: string; price: number; images: { ref: string; url: string }[] } };
    expect(product).toMatchObject({ title: "Latte", price: 3500 });
    expect(product.images).toHaveLength(1);
    const [upload] = await db.select().from(schema.uploads).where(eq(schema.uploads.id, product.images[0]!.ref));
    expect(upload).toMatchObject({ brandId, purpose: "product", status: "ready" });
    expect(stored.has(upload!.fileKey)).toBe(true);

    const missing = await app.inject({ method: "POST", url: `/v1/brands/${brandId}/products/import`, payload: { url: `${site}/nada` }, headers: { authorization: auth } });
    expect(missing.statusCode).toBe(422);
  });

  it("genera ideas de contenido y valida el tipo", async () => {
    const auth = await token(brandId, teamId);
    const ok = await app.inject({ method: "POST", url: `/v1/brands/${brandId}/ideas`, payload: { kind: "image" }, headers: { authorization: auth } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().ideas.length).toBeGreaterThan(0);
    const bad = await app.inject({ method: "POST", url: `/v1/brands/${brandId}/ideas`, payload: { kind: "podcast" }, headers: { authorization: auth } });
    expect(bad.statusCode).toBe(422);
  });

  it("SEO: planifica ideas con IA y escribe una idea cobrando el artículo", async () => {
    const auth = await token(brandId, teamId);
    const bad = await app.inject({ method: "POST", url: `/v1/brands/${brandId}/seo/plan`, payload: { postsPerWeek: 9 }, headers: { authorization: auth } });
    expect(bad.statusCode).toBe(422);
    const plan = await app.inject({ method: "POST", url: `/v1/brands/${brandId}/seo/plan`, payload: { postsPerWeek: 2 }, headers: { authorization: auth } });
    expect(plan.statusCode).toBe(200);
    expect(plan.json()).toEqual({ postsPerWeek: 2, created: 4 });
    const ideas = await db.select().from(schema.seoArticles).where(eq(schema.seoArticles.brandId, brandId));
    expect(ideas).toHaveLength(4);
    expect(ideas.every((idea) => idea.status === "idea" && idea.format && idea.keyword)).toBe(true);

    const idea = ideas[0]!;
    const before = await balanceOf(db, teamId);
    const write = await app.inject({ method: "POST", url: `/v1/brands/${brandId}/seo/articles/${idea.id}/write`, headers: { authorization: auth } });
    expect(write.statusCode).toBe(202);
    const job = jobs.find((entry) => entry.data.seoArticleId === idea.id);
    expect(job).toMatchObject({ name: "text", data: { kind: "blog", threadId: null } });
    expect(String(job!.data.request)).toContain(idea.topic);
    expect((await balanceOf(db, teamId)).reservedHundredths).toBeGreaterThan(before.reservedHundredths);
    const again = await app.inject({ method: "POST", url: `/v1/brands/${brandId}/seo/articles/${idea.id}/write`, headers: { authorization: auth } });
    expect(again.statusCode).toBe(409);
    const [writing] = await db.select({ status: schema.seoArticles.status }).from(schema.seoArticles).where(eq(schema.seoArticles.id, idea.id));
    expect(writing!.status).toBe("writing");
  });

  it("SEO: sin créditos la idea vuelve a quedar disponible", async () => {
    const auth = await token(poorBrandId, poorTeamId);
    const [idea] = await db
      .insert(schema.seoArticles)
      .values({ brandId: poorBrandId, topic: "Cómo elegir café", status: "idea", scheduledAt: new Date(Date.now() + 86_400_000) })
      .returning();
    const write = await app.inject({ method: "POST", url: `/v1/brands/${poorBrandId}/seo/articles/${idea!.id}/write`, headers: { authorization: auth } });
    expect(write.statusCode).toBe(402);
    const [after] = await db.select({ status: schema.seoArticles.status }).from(schema.seoArticles).where(eq(schema.seoArticles.id, idea!.id));
    expect(after!.status).toBe("idea");
    const assets = await db.select({ type: schema.creativeAssets.assetType }).from(schema.creativeAssets).where(eq(schema.creativeAssets.brandId, poorBrandId));
    expect(assets.filter((asset) => asset.type === "blog")).toHaveLength(0);
  });

  it("SEO: las automatizaciones proponen ideas el lunes y escriben las cercanas a nombre de quien las activó", async () => {
    await saveSeoAutomations(db, brandId, userId, { postsPerWeek: 2, autoIdeas: true, autoWrite: false, autoApprove: false });
    // Lunes lejano: el plan del test anterior no cubre su semana siguiente.
    const monday = new Date("2027-01-04T15:00:00Z");
    const count = async () => (await db.select().from(schema.seoArticles).where(eq(schema.seoArticles.brandId, brandId))).length;
    // La base es compartida: se cuentan solo las ideas de la marca del test.
    const before = await count();
    expect((await runSeoAutomations(agentDeps, monday)).ideas).toBeGreaterThanOrEqual(2);
    expect(await count()).toBe(before + 2);
    await runSeoAutomations(agentDeps, new Date(monday.getTime() + 300_000));
    expect(await count()).toBe(before + 2);

    await saveSeoAutomations(db, brandId, userId, { postsPerWeek: 2, autoIdeas: true, autoWrite: true, autoApprove: false });
    // Fechas de 2027: fuera del horizonte de un agente local que comparta la base con el reloj real.
    const [soon] = await db
      .insert(schema.seoArticles)
      .values({ brandId, topic: "Café filtrado", status: "idea", scheduledAt: new Date(monday.getTime() + 86_400_000) })
      .returning();
    const now = new Date(monday.getTime() + 600_000);
    const done = await runSeoAutomations(agentDeps, now);
    expect(done.writing).toBeGreaterThan(0);
    const job = jobs.find((entry) => entry.data.seoArticleId === soon!.id);
    expect(job).toMatchObject({ name: "text", data: { kind: "blog", teamId } });
    const [blog] = await db.select({ createdBy: schema.creativeAssets.createdBy }).from(schema.creativeAssets).where(eq(schema.creativeAssets.id, job!.data.assetId as string));
    expect(blog!.createdBy).toBe(userId);
    expect(jobs.filter((entry) => entry.data.seoArticleId === soon!.id)).toHaveLength(1);
    await runSeoAutomations(agentDeps, now);
    expect(jobs.filter((entry) => entry.data.seoArticleId === soon!.id)).toHaveLength(1);
    await saveSeoAutomations(db, brandId, userId, { postsPerWeek: 2, autoIdeas: false, autoWrite: false, autoApprove: false });
  });

  it("competencia: busca anunciantes, los sigue sin duplicar y encola la lectura", async () => {
    const auth = await token(brandId, teamId);
    const short = await app.inject({ method: "GET", url: `/v1/brands/${brandId}/competitors/search?q=a`, headers: { authorization: auth } });
    expect(short.statusCode).toBe(422);
    const search = await app.inject({ method: "GET", url: `/v1/brands/${brandId}/competitors/search?q=Tostadores`, headers: { authorization: auth } });
    expect(search.statusCode).toBe(200);
    const advertisers = search.json().advertisers as { pageId: string; name: string }[];
    expect(advertisers.length).toBeGreaterThan(1);
    const before = adsJobs.length;
    const save = await app.inject({ method: "POST", url: `/v1/brands/${brandId}/competitors/advertisers`, payload: { advertisers: advertisers.slice(0, 2) }, headers: { authorization: auth } });
    expect(save.statusCode).toBe(202);
    const saved = save.json().competitors as { id: string; adsScrapeStatus: string }[];
    expect(saved.map((row) => row.adsScrapeStatus)).toEqual(["running", "running"]);
    expect(adsJobs.slice(before)).toEqual(saved.map((row) => ({ kind: "competitors", brandId, competitorId: row.id })));
    // Volver a guardar el mismo anunciante actualiza, no duplica.
    await app.inject({ method: "POST", url: `/v1/brands/${brandId}/competitors/advertisers`, payload: { advertisers: advertisers.slice(0, 1) }, headers: { authorization: auth } });
    const pageIds = advertisers.slice(0, 2).map((advertiser) => advertiser.pageId);
    const followed = and(eq(schema.brandCompetitors.brandId, brandId), inArray(schema.brandCompetitors.facebookPageId, pageIds));
    expect(await db.$count(schema.brandCompetitors, followed)).toBe(2);
    const refresh = await app.inject({ method: "POST", url: `/v1/brands/${brandId}/competitors/${saved[0]!.id}/refresh`, headers: { authorization: auth } });
    expect(refresh.statusCode).toBe(202);
    const foreign = await app.inject({ method: "POST", url: `/v1/brands/${poorBrandId}/competitors/${saved[0]!.id}/refresh`, headers: { authorization: auth } });
    expect(foreign.statusCode).toBe(403);
    const missing = await app.inject({ method: "POST", url: `/v1/brands/${brandId}/competitors/${crypto.randomUUID()}/refresh`, headers: { authorization: auth } });
    expect(missing.statusCode).toBe(404);
  });

  it("Ads: prepara un borrador sin lanzar y no lanza borradores incompletos", async () => {
    const auth = await token(brandId, teamId);
    const queued = adsJobs.length;
    const blocked = await post(`/v1/brands/${brandId}/threads`, { text: "¿Cómo van mis campañas?", attachments: [] }, auth);
    expect(blocked.events.at(-1)).toMatchObject({ event: "done", data: { status: "idle" } });
    const account = { id: `fake-metaads-${brandId}`, platform: "metaads", username: "ads", displayName: "Ads", avatarUrl: null, active: true };
    const connection = await upsertAdsConnection(db, brandId, account);
    const adAccount = { id: "act_1", name: "Cuenta", currency: "CLP", timezone: "America/Santiago", minimumDailyBudget: 1000, selectable: true, unusableReason: null };
    await selectAdAccount(db, brandId, connection.id, adAccount);
    const [asset] = await db
      .insert(schema.creativeAssets)
      .values({ brandId, teamId, assetType: "image", status: "ready", fileKey: "a.png" })
      .returning({ id: schema.creativeAssets.id });

    await post(`/v1/brands/${brandId}/threads`, { text: `Arma un anuncio con ${asset!.id}`, attachments: [] }, auth);
    const drafts = await db.select().from(schema.adDrafts).where(eq(schema.adDrafts.brandId, brandId));
    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toMatchObject({ status: "editing", state: { creatives: [{ assetId: asset!.id }] } });
    expect(adsJobs).toHaveLength(queued);

    const launch = await app.inject({ method: "POST", url: `/v1/brands/${brandId}/ads/drafts/${drafts[0]!.id}/launch`, headers: { authorization: auth } });
    expect(launch.statusCode).toBe(422);
    expect(adsJobs).toHaveLength(queued);
  });

  /** Widget de aprobación más reciente entre los eventos. */
  const approvalOf = (events: AgentEvent[]) => items(events).findLast((item) => item.type === "widget" && "widget" in item.payload && item.payload.widget.kind === "approval");
  const decide = (threadId: string, itemId: string, decision: string, auth: string) =>
    post(`/v1/threads/${threadId}/actions`, { itemId, type: "chizpa.approval.decide", payload: { decision } }, auth, strictApp);

  it("gasto sobre el umbral: pide aprobación, ejecuta una sola vez al aprobar", async () => {
    const auth = await token(brandId, teamId);
    const created = await post(`/v1/brands/${brandId}/threads`, { text: "Crea 1 imagen de un latte", attachments: [] }, auth, strictApp);
    const threadId = (created.events[0]!.data as { thread: { id: string } }).thread.id;
    const pending = approvalOf(created.events);
    expect(pending?.payload).toMatchObject({ widget: { kind: "approval", action: "spend_credits", tool: "generate_image", credits: 1 } });
    expect(created.events.at(-1)).toMatchObject({ event: "done", data: { status: "awaiting_input" } });
    const threadJobs = () => jobs.filter((job) => job.data.threadId === threadId);
    expect(threadJobs()).toHaveLength(0);

    const approved = await decide(threadId, pending!.id, "approved", auth);
    expect(approved.status).toBe(200);
    expect(items(approved.events).find((item) => item.id === pending!.id)?.payload).toMatchObject({ widget: { decision: "approved" } });
    expect(threadJobs()).toHaveLength(1);
    expect((await decide(threadId, pending!.id, "approved", auth)).status).toBe(409);

    // Repetir el mensaje de aprobación no reutiliza la aprobación ya consumida.
    const widgetPayload = pending!.payload as { widget: { requestId: string } };
    const replay = await post(`/v1/threads/${threadId}/messages`, { text: `Apruebo (approvalId ${widgetPayload.widget.requestId})`, attachments: [] }, auth, strictApp);
    expect(approvalOf(replay.events)).toBeDefined();
    expect(threadJobs()).toHaveLength(1);
  });

  it("gasto rechazado: no encola nada", async () => {
    const auth = await token(brandId, teamId);
    const created = await post(`/v1/brands/${brandId}/threads`, { text: "Crea 1 imagen de un capuccino", attachments: [] }, auth, strictApp);    const threadId = (created.events[0]!.data as { thread: { id: string } }).thread.id;
    const rejected = await decide(threadId, approvalOf(created.events)!.id, "rejected", auth);
    expect(rejected.events.at(-1)).toMatchObject({ event: "done", data: { status: "idle" } });
    expect(jobs.filter((job) => job.data.threadId === threadId)).toHaveLength(0);
  });

  it("desconecta una red solo con aprobación", async () => {
    const auth = await token(brandId, teamId);
    await upsertSocialAccount(db, brandId, { id: "fake-instagram-0a1b2c3d", platform: "instagram", username: "demo", displayName: "Demo", avatarUrl: null, active: true });
    const created = await post(`/v1/brands/${brandId}/threads`, { text: "Desconecta instagram", attachments: [] }, auth, strictApp);
    const threadId = (created.events[0]!.data as { thread: { id: string } }).thread.id;
    const pending = approvalOf(created.events);
    expect(pending?.payload).toMatchObject({ widget: { action: "disconnect", tool: "disconnect_account", args: { platform: "instagram" } } });
    expect((await listSocialAccounts(db, brandId)).some((account) => account.provider === "instagram")).toBe(true);
    await decide(threadId, pending!.id, "approved", auth);
    expect((await listSocialAccounts(db, brandId)).some((account) => account.provider === "instagram")).toBe(false);
  });

  it("activar una campaña exige aprobación; pausarla no", async () => {
    const auth = await token(brandId, teamId);
    const [adAccount] = await db.select().from(schema.adAccounts).where(eq(schema.adAccounts.brandId, brandId));
    const [campaign] = await db
      .insert(schema.adCampaigns)
      .values({ adAccountId: adAccount!.id, externalId: `c-${crypto.randomUUID()}`, name: "Verano", status: "paused" })
      .returning({ id: schema.adCampaigns.id });
    const before = adsJobs.length;
    const paused = await post(`/v1/brands/${brandId}/threads`, { text: `Pausa la campaña ${campaign!.id}`, attachments: [] }, auth, strictApp);
    expect(approvalOf(paused.events)).toBeUndefined();
    expect(adsJobs.slice(before)).toEqual([{ kind: "status", brandId, campaignId: campaign!.id, status: "paused" }]);

    const created = await post(`/v1/brands/${brandId}/threads`, { text: `Activa la campaña ${campaign!.id}`, attachments: [] }, auth, strictApp);
    const threadId = (created.events[0]!.data as { thread: { id: string } }).thread.id;
    const pending = approvalOf(created.events);
    expect(pending?.payload).toMatchObject({ widget: { action: "launch_ad", tool: "update_ad_campaign_status", args: { campaignId: campaign!.id, status: "active" } } });
    expect(adsJobs).toHaveLength(before + 1);
    await decide(threadId, pending!.id, "approved", auth);
    expect(adsJobs.at(-1)).toEqual({ kind: "status", brandId, campaignId: campaign!.id, status: "active" });
    expect(adsJobs).toHaveLength(before + 2);
  });

  it("impersonación (claim imp): no aprueba acciones, no lanza ads ni borra hilos", async () => {
    const auth = await token(brandId, teamId);
    const imp = await token(brandId, teamId, userId, { imp: true });
    const created = await post(`/v1/brands/${brandId}/threads`, { text: "Crea 1 imagen de un latte", attachments: [] }, auth, strictApp);
    const threadId = (created.events[0]!.data as { thread: { id: string } }).thread.id;
    const pending = approvalOf(created.events);
    const before = jobs.length;
    expect((await decide(threadId, pending!.id, "approved", imp)).status).toBe(403);
    expect(jobs).toHaveLength(before);
    expect((await app.inject({ method: "DELETE", url: `/v1/threads/${threadId}`, headers: { authorization: imp } })).statusCode).toBe(403);
    const launch = await app.inject({ method: "POST", url: `/v1/brands/${brandId}/ads/drafts/${crypto.randomUUID()}/launch`, headers: { authorization: imp } });
    expect(launch.statusCode).toBe(403);
    // Sin `imp` el mismo hilo sí se puede decidir y borrar.
    expect((await decide(threadId, pending!.id, "rejected", auth)).status).toBe(200);
    expect((await app.inject({ method: "DELETE", url: `/v1/threads/${threadId}`, headers: { authorization: auth } })).statusCode).toBe(204);
  });

  it("un miembro sin rol de administración no lanza ads ni aprueba activarlas o desconectar", async () => {
    const member = await token(brandId, teamId, memberId);
    const launch = await app.inject({ method: "POST", url: `/v1/brands/${brandId}/ads/drafts/${crypto.randomUUID()}/launch`, headers: { authorization: member } });
    expect(launch.statusCode).toBe(403);

    await upsertSocialAccount(db, brandId, { id: "fake-instagram-member", platform: "instagram", username: "demo", displayName: "Demo", avatarUrl: null, active: true });
    const created = await post(`/v1/brands/${brandId}/threads`, { text: "Desconecta instagram", attachments: [] }, member, strictApp);
    const threadId = (created.events[0]!.data as { thread: { id: string } }).thread.id;
    const pending = approvalOf(created.events);
    expect((await decide(threadId, pending!.id, "approved", member)).status).toBe(403);
    expect((await listSocialAccounts(db, brandId)).some((account) => account.provider === "instagram")).toBe(true);
    // Rechazar sí puede cualquier miembro.
    expect((await decide(threadId, pending!.id, "rejected", member)).status).toBe(200);
  });

  it("limita los turnos por usuario y por equipo", async () => {
    const limited = await buildServer({ ...agentDeps, messageLimits: { perUserPerMinute: 2, perTeamPerMinute: 1_000 } } as never, { appUrl: "http://localhost:3000", jwtSecret: SECRET, logLevel: "silent" });
    const sender = `limit-user-${crypto.randomUUID()}`;
    await db.insert(schema.user).values({ id: sender, name: "Límite", email: `${sender}@test.chizpa.dev` });
    await db.insert(schema.member).values({ id: crypto.randomUUID(), organizationId: teamId, userId: sender, role: "member" });
    const auth = await token(brandId, teamId, sender);
    const statuses = [];
    for (let i = 0; i < 3; i++) statuses.push((await post(`/v1/brands/${brandId}/threads`, { text: "Hola", attachments: [] }, auth, limited)).status);
    expect(statuses).toEqual([200, 200, 429]);
    await limited.close();

    const teamLimited = await buildServer({ ...agentDeps, messageLimits: { perUserPerMinute: 1_000, perTeamPerMinute: 1 } } as never, { appUrl: "http://localhost:3000", jwtSecret: SECRET, logLevel: "silent" });
    // Equipo nuevo: el contador del equipo es por ventana y lo comparten las demás pruebas.
    const freshTeam = crypto.randomUUID();
    await db.insert(schema.organization).values({ id: freshTeam, name: "Límite", slug: `agent-${freshTeam}` });
    await db.insert(schema.member).values([
      { id: crypto.randomUUID(), organizationId: freshTeam, userId: sender, role: "owner" },
      { id: crypto.randomUUID(), organizationId: freshTeam, userId: memberId, role: "member" },
    ]);
    const [freshBrand] = await db.insert(schema.brands).values({ teamId: freshTeam, name: "Límite" }).returning({ id: schema.brands.id });
    const first = await post(`/v1/brands/${freshBrand!.id}/threads`, { text: "Hola", attachments: [] }, await token(freshBrand!.id, freshTeam, sender), teamLimited);
    const second = await post(`/v1/brands/${freshBrand!.id}/threads`, { text: "Hola", attachments: [] }, await token(freshBrand!.id, freshTeam, memberId), teamLimited);
    expect([first.status, second.status]).toEqual([200, 429]);
    await teamLimited.close();
    await db.delete(schema.organization).where(eq(schema.organization.id, freshTeam));
    await db.delete(schema.user).where(eq(schema.user.id, sender));
  });

  it("consulta integraciones y analytics del perfil social", async () => {
    const auth = await token(brandId, teamId);
    const integrations = await post(`/v1/brands/${brandId}/threads`, { text: "¿Qué integraciones tengo?", attachments: [] }, auth);
    expect(integrations.events.at(-1)).toMatchObject({ event: "done", data: { status: "idle" } });
    await db.update(schema.brands).set({ zernioProfileId: "profile-test" }).where(eq(schema.brands.id, brandId));
    await post(`/v1/brands/${brandId}/threads`, { text: "Muéstrame las métricas", attachments: [] }, auth);
    expect(analyticsQueries.at(-1)).toMatchObject({ profileId: "profile-test", limit: 20 });
  });

  it("lista hilos y pagina ítems", async () => {
    const auth = await token(brandId, teamId);
    const list = await app.inject({ method: "GET", url: `/v1/brands/${brandId}/threads`, headers: { authorization: auth } });
    const threads = list.json().threads as { id: string }[];
    expect(threads.length).toBeGreaterThanOrEqual(3);
    const page = await app.inject({ method: "GET", url: `/v1/threads/${threads[0]!.id}/items?afterSeq=1`, headers: { authorization: auth } });
    expect((page.json().items as ThreadItem[]).every((item) => item.seq > 1)).toBe(true);
  });
});
