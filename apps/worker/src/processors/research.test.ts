/**
 * Research contra Postgres real y un sitio HTTP local, con almacenamiento en
 * memoria y el proveedor `fake`. Se omite sin `TEST_DATABASE_URL`.
 */
import { aiConfig } from "@chizpa/ai";
import { createDb, schema, type Database } from "@chizpa/db";
import { createFakeAdLibrary, createFakeAdsProvider, createFakeSocialProvider } from "@chizpa/integrations";
import { createSafeFetcher } from "@chizpa/scrape";
import type { Storage } from "@chizpa/storage";
import { UnrecoverableError } from "bullmq";
import { eq } from "drizzle-orm";
import type { Redis } from "ioredis";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { WorkerDeps } from "../deps";
import { failResearch, processResearch } from "./research";

const url = process.env.TEST_DATABASE_URL;
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");

const HOME = `<html lang="es"><head><title>Café Ana</title>
<meta name="description" content="Café de especialidad tostado en Santiago para llevar a casa.">
<meta name="theme-color" content="#c8102e">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Playfair+Display&family=Inter">
<script type="application/ld+json">{"@type":"Product","name":"Latte","image":"/latte.png","offers":{"price":"3500","priceCurrency":"CLP"}}</script>
</head><body><header><a href="/"><img src="/logo.png" alt="logo"></a></header><main>Tostamos café. <a href="/nosotros">Nosotros</a></main></body></html>`;

const ROUTES: Record<string, [string, string | Buffer]> = {
  "/": ["text/html", HOME],
  "/nosotros": ["text/html", "<html><body><main>Historia</main></body></html>"],
  "/logo.png": ["image/png", PNG],
  "/latte.png": ["image/png", PNG],
  "/bloqueado/": ["text/html", HOME],
  "/robots.txt": ["text/plain", "User-agent: *\nDisallow: /bloqueado/"],
};

describe.skipIf(!url)("research de marca", () => {
  let db: Database;
  let deps: WorkerDeps;
  let server: Server;
  let site: string;
  const files = new Map<string, Uint8Array | string>();
  const teamId = crypto.randomUUID();

  /** Marca nueva con una edición previa del usuario en el tono. */
  async function newBrand() {
    const [brand] = await db.insert(schema.brands).values({ teamId, name: "Mi café", onboardingStep: "analyzing", researchStatus: "running" }).returning();
    await db.insert(schema.brandDna).values({ brandId: brand!.id, toneOfVoice: "Mío" });
    return brand!.id;
  }

  beforeAll(async () => {
    server = createServer((req, res) => {
      const route = ROUTES[(req.url ?? "").split("?")[0]!];
      if (!route) return res.writeHead(404).end();
      res.writeHead(200, { "content-type": route[0] }).end(route[1]);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    site = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    db = createDb(url, { max: 5 });
    await db.insert(schema.organization).values({ id: teamId, name: "Research", slug: `research-${teamId}` });
    const storage = {
      ensureBucket: async () => undefined,
      put: async (key: string, body: Uint8Array | string) => void files.set(key, body),
      putStream: async () => undefined,
      get: async (key: string) => files.get(key) as Uint8Array,
      url: async (key: string) => `https://cdn.test/${key}`,
      downloadUrl: async (key: string) => `https://cdn.test/${key}?download`,
      uploadUrl: async (key: string) => `https://cdn.test/${key}?upload`,
      getHead: async () => new Uint8Array(),
      head: async (key: string) => (files.has(key) ? { size: 1, contentType: undefined } : null),
      remove: async (keys: string[]) => keys.forEach((key) => files.delete(key)),
    } satisfies Storage;
    deps = {
      db,
      publisher: {} as Redis,
      storage,
      ai: aiConfig({ AI_PROVIDER: "fake" }),
      fetcher: createSafeFetcher({ allowHosts: ["127.0.0.1"] }),
      social: createFakeSocialProvider(),
      ads: createFakeAdsProvider(),
      adLibrary: createFakeAdLibrary(),
      blog: { credentialsKey: null, publish: async () => ({ liveUrl: null }) },
      log: pino({ level: "silent" }),
    };
  });

  afterAll(async () => {
    await deps.fetcher.close();
    await db.delete(schema.organization).where(eq(schema.organization.id, teamId));
    await db.$client.end();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("llena el Brand DNA sobre 50 % sin pisar lo editado y avanza el onboarding", async () => {
    const brandId = await newBrand();
    await processResearch(deps, { brandId, url: `${site}/` });

    const [brand] = await db.select().from(schema.brands).where(eq(schema.brands.id, brandId));
    expect(brand).toMatchObject({ researchStatus: "done", onboardingStep: "brand-dna-review", name: "Mi café" });
    expect(brand!.description).toContain("Café de especialidad");
    expect(brand!.logoKey && files.has(brand!.logoKey)).toBe(true);
    expect(brand!.dnaScore).toBeGreaterThan(50);

    const [dna] = await db.select().from(schema.brandDna).where(eq(schema.brandDna.brandId, brandId));
    expect(dna!.toneOfVoice).toBe("Mío");
    expect(dna!.painPoints.length).toBeGreaterThan(0);

    const colors = await db.select().from(schema.brandColors).where(eq(schema.brandColors.brandId, brandId));
    expect(colors[0]?.hex).toBe("#C8102E");
    const fonts = await db.select().from(schema.brandFonts).where(eq(schema.brandFonts.brandId, brandId));
    expect(fonts.map((font) => font.googleFontName).sort()).toEqual(["Inter", "Playfair Display"]);
    const products = await db.select().from(schema.brandProducts).where(eq(schema.brandProducts.brandId, brandId));
    expect(products).toHaveLength(1);
    expect(products[0]).toMatchObject({ title: "Latte", currency: "CLP" });
    expect(files.has(products[0]!.images[0]!)).toBe(true);
  });

  it("no reintenta si robots.txt lo prohíbe y deja el motivo", async () => {
    const brandId = await newBrand();
    const error = await processResearch(deps, { brandId, url: `${site}/bloqueado/` }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(UnrecoverableError);
    await failResearch(deps, brandId, error);
    const [brand] = await db.select().from(schema.brands).where(eq(schema.brands.id, brandId));
    expect(brand).toMatchObject({ researchStatus: "failed", researchError: "robots" });
  });
});
