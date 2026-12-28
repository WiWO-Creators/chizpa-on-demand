/**
 * Rastreo acotado de un sitio: respeta robots.txt, prioriza páginas
 * informativas del mismo origen y reúne CSS y productos.
 */
import robotsParser from "robots-parser";
import { dominantColors, cssFontFamilies, extractPage, shopifyProducts, type PageSignals, type ScrapedProduct } from "./extract";
import { SCRAPE_USER_AGENT, ScrapeError, type SafeFetcher } from "./safe-fetch";

export const CRAWL_LIMITS = {
  maxPages: 15,
  concurrency: 3,
  htmlBytes: 2 * 1024 * 1024,
  cssBytes: 512 * 1024,
  maxStylesheets: 3,
  requestTimeoutMs: 15_000,
  maxProducts: 12,
  maxColors: 6,
} as const;

const HTML_TYPES = ["text/html", "application/xhtml+xml"];
const decoder = new TextDecoder();

/** Palabras que indican páginas útiles para entender la marca. */
const PRIORITY_WORDS = [
  "about", "nosotros", "quienes", "sobre", "historia", "story", "products", "productos", "shop", "tienda", "store",
  "services", "servicios", "pricing", "precios", "planes", "menu", "carta", "collections", "colecciones", "faq",
];
const SKIP_PATTERN = /\.(pdf|jpe?g|png|gif|webp|svg|zip|mp4|mov|mp3|css|js|xml)$|\/(cart|carrito|checkout|login|account|cuenta|wp-admin|search)\b/i;

export interface SiteResearch {
  pages: PageSignals[];
  colors: string[];
  fonts: string[];
  logoCandidates: string[];
  products: ScrapedProduct[];
}

/**
 * Prioridad de un enlace (menor = antes).
 * @param link URL.
 */
function linkRank(link: string): number {
  const path = new URL(link).pathname.toLowerCase();
  const index = PRIORITY_WORDS.findIndex((word) => path.includes(word));
  return (index === -1 ? PRIORITY_WORDS.length : index) * 10 + path.split("/").length;
}

/**
 * Enlaces del mismo origen aún no visitados, ordenados por prioridad.
 * @param pages Páginas ya leídas.
 * @param origin Origen del sitio.
 * @param seen URLs ya encoladas.
 */
function nextLinks(pages: PageSignals[], origin: string, seen: Set<string>): string[] {
  const candidates = pages
    .flatMap((page) => page.links)
    .filter((link) => {
      const url = new URL(link);
      url.search = "";
      return url.origin === origin && !seen.has(url.toString()) && !SKIP_PATTERN.test(url.pathname);
    })
    .map((link) => {
      const url = new URL(link);
      url.search = "";
      return url.toString();
    });
  return [...new Set(candidates)].sort((a, b) => linkRank(a) - linkRank(b));
}

/**
 * Lee robots.txt; si no existe o falla, todo está permitido.
 * @param fetcher Fetcher seguro.
 * @param origin Origen del sitio.
 */
async function loadRobots(fetcher: SafeFetcher, origin: string) {
  const robotsUrl = `${origin}/robots.txt`;
  try {
    const { body } = await fetcher.get(robotsUrl, { maxBytes: 256 * 1024, timeoutMs: 5_000, accept: ["text/plain"] });
    return robotsParser(robotsUrl, decoder.decode(body));
  } catch {
    return robotsParser(robotsUrl, "");
  }
}

/**
 * Descarga y analiza una página HTML.
 * @param fetcher Fetcher seguro.
 * @param url URL absoluta.
 */
export async function fetchPage(fetcher: SafeFetcher, url: string): Promise<PageSignals> {
  const resource = await fetcher.get(url, { maxBytes: CRAWL_LIMITS.htmlBytes, timeoutMs: CRAWL_LIMITS.requestTimeoutMs, accept: HTML_TYPES });
  return extractPage(decoder.decode(resource.body), resource.url);
}

/**
 * Productos de Shopify si el sitio es una tienda Shopify (si no, vacío).
 * @param fetcher Fetcher seguro.
 * @param origin Origen.
 */
async function fetchShopifyProducts(fetcher: SafeFetcher, origin: string): Promise<ScrapedProduct[]> {
  try {
    const resource = await fetcher.get(`${origin}/products.json?limit=${CRAWL_LIMITS.maxProducts}`, {
      maxBytes: CRAWL_LIMITS.htmlBytes,
      timeoutMs: CRAWL_LIMITS.requestTimeoutMs,
      accept: ["application/json"],
    });
    return shopifyProducts(JSON.parse(decoder.decode(resource.body)), origin, CRAWL_LIMITS.maxProducts);
  } catch {
    return [];
  }
}

/**
 * CSS externo de las primeras hojas de estilo del mismo origen.
 * @param fetcher Fetcher seguro.
 * @param page Página principal.
 */
async function fetchStylesheets(fetcher: SafeFetcher, page: PageSignals): Promise<string> {
  const origin = new URL(page.url).origin;
  const sheets = page.stylesheets.filter((href) => new URL(href).origin === origin).slice(0, CRAWL_LIMITS.maxStylesheets);
  const results = await Promise.allSettled(
    sheets.map((href) => fetcher.get(href, { maxBytes: CRAWL_LIMITS.cssBytes, timeoutMs: CRAWL_LIMITS.requestTimeoutMs, accept: ["text/css"] })),
  );
  return results.map((result) => (result.status === "fulfilled" ? decoder.decode(result.value.body) : "")).join("\n");
}

/**
 * Rastrea el sitio desde su portada.
 * @param fetcher Fetcher seguro.
 * @param startUrl URL de la marca.
 * @param signal Cancelación.
 * @throws ScrapeError si la portada no se puede leer o robots.txt la bloquea.
 */
export async function researchSite(fetcher: SafeFetcher, startUrl: string, signal?: AbortSignal): Promise<SiteResearch> {
  const origin = new URL(startUrl).origin;
  const robots = await loadRobots(fetcher, origin);
  if (robots.isAllowed(startUrl, SCRAPE_USER_AGENT) === false) throw new ScrapeError("robots", "robots.txt no permite leer el sitio.");

  const home = await fetchPage(fetcher, startUrl);
  const pages = [home];
  const seen = new Set([startUrl, home.url]);
  while (pages.length < CRAWL_LIMITS.maxPages && !signal?.aborted) {
    const batch = nextLinks(pages, origin, seen)
      .filter((link) => robots.isAllowed(link, SCRAPE_USER_AGENT) !== false)
      .slice(0, Math.min(CRAWL_LIMITS.concurrency, CRAWL_LIMITS.maxPages - pages.length));
    if (batch.length === 0) break;
    batch.forEach((link) => seen.add(link));
    const results = await Promise.allSettled(batch.map((link) => fetchPage(fetcher, link)));
    for (const result of results) if (result.status === "fulfilled") pages.push(result.value);
  }

  const [externalCss, shopify] = await Promise.all([fetchStylesheets(fetcher, home), fetchShopifyProducts(fetcher, origin)]);
  const css = `${home.inlineCss}\n${externalCss}`;
  const colors = [...new Set([...(home.themeColor ? [home.themeColor] : []), ...dominantColors(css, CRAWL_LIMITS.maxColors)])];
  const fonts = [...new Set([...pages.flatMap((page) => page.fonts), ...cssFontFamilies(css)])];
  const byTitle = new Map<string, ScrapedProduct>();
  for (const product of [...shopify, ...pages.flatMap((page) => page.products)]) {
    if (!byTitle.has(product.title.toLowerCase())) byTitle.set(product.title.toLowerCase(), product);
  }
  return {
    pages,
    colors: colors.slice(0, CRAWL_LIMITS.maxColors),
    fonts: fonts.slice(0, 4),
    logoCandidates: [...new Set(pages.flatMap((page) => page.logoCandidates))],
    products: [...byTitle.values()].slice(0, CRAWL_LIMITS.maxProducts),
  };
}

/**
 * Datos de un producto desde su página (importación rápida por URL).
 * @param fetcher Fetcher seguro.
 * @param url Página del producto.
 */
export async function scrapeProductPage(fetcher: SafeFetcher, url: string): Promise<ScrapedProduct> {
  const page = await fetchPage(fetcher, url);
  const fromJsonLd = page.products[0];
  return {
    title: fromJsonLd?.title ?? page.title ?? new URL(page.url).hostname,
    description: fromJsonLd?.description ?? page.description,
    price: fromJsonLd?.price ?? null,
    currency: fromJsonLd?.currency ?? null,
    url: page.url,
    imageUrl: fromJsonLd?.imageUrl ?? page.ogImage,
  };
}
