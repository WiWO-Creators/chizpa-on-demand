import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cssFontFamilies, dominantColors, extractPage, googleFontFamilies, researchSite, scrapeProductPage } from "./index";
import { assertFetchableUrl, createPublicFetch, createSafeFetcher, isPublicAddress, ScrapeError } from "./safe-fetch";

const HOME = `<!doctype html><html lang="es"><head>
<title>Café Ana · Tostadores</title>
<meta name="description" content="Café de especialidad tostado en Santiago.">
<meta name="theme-color" content="#c8102e">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Playfair+Display:wght@700&family=Inter">
<link rel="stylesheet" href="/site.css">
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[
  {"@type":"Organization","name":"Café Ana","logo":"/logo.png"},
  {"@type":"Product","name":"Latte de vainilla","description":"Espresso con leche","image":"/latte.jpg",
   "offers":{"@type":"Offer","price":"3500","priceCurrency":"CLP"}}]}</script>
</head><body><header><a href="/"><img src="/logo.png" alt="Café Ana logo"></a></header>
<main><h1>Café recién tostado</h1><p>Somos tostadores de barrio.</p>
<a href="/nosotros">Nosotros</a><a href="/carrito">Carrito</a><a href="/secreto">Secreto</a>
<a href="https://otro.example/x">Fuera</a></main></body></html>`;

const ROUTES: Record<string, [string, string]> = {
  "/": ["text/html", HOME],
  "/nosotros": ["text/html", "<html><body><main>Nuestra historia empezó en 2010.</main></body></html>"],
  "/secreto": ["text/html", "<html><body>no debería leerse</body></html>"],
  "/site.css": ["text/css", "body{color:#1a1a1a;font-family:'Inter',sans-serif} .btn{background:#C8102E} .x{color:#c8102e} .y{color:#ffffff}"],
  "/robots.txt": ["text/plain", "User-agent: *\nDisallow: /secreto"],
  "/products.json": ["application/json", JSON.stringify({ products: [{ title: "Grano Etiopía", body_html: "<p>Notas florales</p>", handle: "etiopia", variants: [{ price: "12990" }], images: [{ src: "/etiopia.jpg" }] }] })],
  "/grande": ["text/html", "x".repeat(3 * 1024 * 1024)],
};

const LOCAL = ["127.0.0.1"];
let server: Server;
let base: string;

beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url === "/redirect-privado") {
      res.writeHead(302, { location: "http://169.254.169.254/latest/meta-data" });
      return res.end();
    }
    const route = ROUTES[(req.url ?? "").split("?")[0]!];
    if (!route) {
      res.writeHead(404);
      return res.end();
    }
    res.writeHead(200, { "content-type": `${route[0]}; charset=utf-8` });
    res.end(route[1]);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

describe("protección SSRF", () => {
  it("clasifica IPs públicas y privadas", () => {
    expect(isPublicAddress("8.8.8.8")).toBe(true);
    for (const ip of ["127.0.0.1", "10.0.0.1", "192.168.1.1", "169.254.169.254", "::1", "::ffff:127.0.0.1", "fd00::1", "0.0.0.0", "::ffff:7f00:1", "::7f00:1", "64:ff9b::7f00:1", "2002:7f00:1::1"]) {
      expect(isPublicAddress(ip), ip).toBe(false);
    }
  });

  it("rechaza esquemas, puertos, credenciales y hosts internos", () => {
    for (const url of ["file:///etc/passwd", "http://example.com:6379/", "http://u:p@example.com/", "http://localhost/", "http://127.0.0.1/", "http://[::1]/"]) {
      expect(() => assertFetchableUrl(url), url).toThrow(ScrapeError);
    }
    expect(assertFetchableUrl("https://example.com/a").hostname).toBe("example.com");
  });

  it("bloquea por defecto destinos privados aunque lleguen por DNS", async () => {
    // `localhost` salta el filtro por nombre; debe bloquearlo la resolución DNS.
    const fetcher = createSafeFetcher({ allowHosts: ["localhost"] });
    await expect(fetcher.get(`http://localhost:${new URL(base).port}/`,{ maxBytes: 1000, timeoutMs: 3000, accept: [] })).rejects.toMatchObject({ reason: "blocked" });
    await fetcher.close();
  });

  it("createPublicFetch fija la conexión a IPs públicas (DNS rebinding)", async () => {
    const publicFetch = createPublicFetch();
    const error = await publicFetch(`http://localhost:${new URL(base).port}/`).catch((e: unknown) => e as { cause?: { code?: string } });
    expect((error as { cause?: { code?: string } }).cause?.code).toBe("EBLOCKED");
  });

  it("revalida las redirecciones", async () => {
    const fetcher = createSafeFetcher({ allowHosts: LOCAL });
    await expect(fetcher.get(`${base}/redirect-privado`, { maxBytes: 1000, timeoutMs: 1500, accept: [] })).rejects.toMatchObject({ reason: "blocked" });
    await fetcher.close();
  });

  it("corta respuestas que superan el tamaño", async () => {
    const fetcher = createSafeFetcher({ allowHosts: LOCAL });
    await expect(fetcher.get(`${base}/grande`, { maxBytes: 1024, timeoutMs: 3000, accept: ["text/html"] })).rejects.toMatchObject({ reason: "size" });
    await fetcher.close();
  });
});

describe("extracción", () => {
  it("lee metadatos, logo, fuentes, enlaces y productos JSON-LD", () => {
    const page = extractPage(HOME, "https://cafeana.cl/");
    expect(page.title).toBe("Café Ana · Tostadores");
    expect(page.themeColor).toBe("#C8102E");
    expect(page.logoCandidates[0]).toBe("https://cafeana.cl/logo.png");
    expect(page.fonts).toEqual(["Playfair Display", "Inter"]);
    expect(page.products[0]).toMatchObject({ title: "Latte de vainilla", price: 3500, currency: "CLP", imageUrl: "https://cafeana.cl/latte.jpg" });
    expect(page.text).toContain("Somos tostadores de barrio.");
    expect(page.links).toContain("https://cafeana.cl/nosotros");
  });

  it("obtiene colores y fuentes del CSS", () => {
    expect(dominantColors("a{color:#c8102e}b{color:#C8102E}c{color:#fff}d{color:#1a1a1a}e{color:#eeeeee}", 4)).toEqual(["#C8102E", "#1A1A1A"]);
    expect(cssFontFamilies("h1{font-family:\"Lora\",serif}p{font-family:Arial}q{font-family:var(--x)}")).toEqual(["Lora"]);
    expect(googleFontFamilies("https://fonts.googleapis.com/css?family=Open+Sans:400|Lato")).toEqual(["Open Sans", "Lato"]);
  });
});

describe("rastreo", () => {
  it("respeta robots.txt, omite carrito y fusiona productos de Shopify y JSON-LD", async () => {
    const fetcher = createSafeFetcher({ allowHosts: LOCAL });
    const site = await researchSite(fetcher, `${base}/`);
    await fetcher.close();
    const urls = site.pages.map((page) => new URL(page.url).pathname);
    expect(urls).toContain("/nosotros");
    expect(urls).not.toContain("/secreto");
    expect(urls).not.toContain("/carrito");
    expect(site.colors[0]).toBe("#C8102E");
    expect(site.fonts).toContain("Playfair Display");
    expect(site.products.map((product) => product.title)).toEqual(["Grano Etiopía", "Latte de vainilla"]);
  });

  it("importa un producto desde su página", async () => {
    const fetcher = createSafeFetcher({ allowHosts: LOCAL });
    const product = await scrapeProductPage(fetcher, `${base}/`);
    await fetcher.close();
    expect(product).toMatchObject({ title: "Latte de vainilla", price: 3500 });
  });
});
