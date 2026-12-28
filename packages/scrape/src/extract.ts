/**
 * Extracción de señales de marca desde HTML/CSS: metadatos, logo, colores,
 * fuentes, texto visible, enlaces internos y productos JSON-LD.
 */
import * as cheerio from "cheerio";

/** Caracteres de texto visible conservados por página. */
export const PAGE_TEXT_MAX_CHARS = 6_000;

export interface ScrapedProduct {
  title: string;
  description: string | null;
  price: number | null;
  currency: string | null;
  url: string | null;
  imageUrl: string | null;
}

export interface PageSignals {
  url: string;
  title: string | null;
  description: string | null;
  siteName: string | null;
  ogImage: string | null;
  themeColor: string | null;
  language: string | null;
  logoCandidates: string[];
  stylesheets: string[];
  inlineCss: string;
  fonts: string[];
  text: string;
  links: string[];
  products: ScrapedProduct[];
}

const clean = (value: string | undefined | null) => value?.replace(/\s+/g, " ").trim() || null;

/**
 * Resuelve una URL relativa contra la página; descarta esquemas no http(s).
 * @param href Valor del atributo.
 * @param base URL de la página.
 */
export function absoluteUrl(href: string | undefined | null, base: string): string | null {
  if (!href) return null;
  try {
    const url = new URL(href.trim(), base);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}

/**
 * Familias de Google Fonts en un href de `fonts.googleapis.com`.
 * @param href URL del stylesheet.
 */
export function googleFontFamilies(href: string): string[] {
  try {
    const url = new URL(href);
    if (url.hostname !== "fonts.googleapis.com") return [];
    return url.searchParams
      .getAll("family")
      .flatMap((value) => value.split("|"))
      .map((family) => family.split(":")[0]!.replace(/\+/g, " ").trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

const GENERIC_FONTS = new Set([
  "serif", "sans-serif", "monospace", "cursive", "fantasy", "system-ui", "inherit", "initial", "unset",
  "arial", "helvetica", "helvetica neue", "times new roman", "georgia", "verdana", "tahoma", "segoe ui",
  "roboto mono", "-apple-system", "blinkmacsystemfont", "apple color emoji", "segoe ui emoji", "ui-sans-serif",
  "ui-serif", "ui-monospace", "var",
]);

/**
 * Familias declaradas en `font-family`, en orden de aparición, sin genéricas.
 * @param css Hojas de estilo concatenadas.
 */
export function cssFontFamilies(css: string): string[] {
  const families: string[] = [];
  for (const match of css.matchAll(/font-family\s*:\s*([^;}]+)/gi)) {
    const first = match[1]!.split(",")[0]!.replace(/["']/g, "").trim();
    if (first && !first.startsWith("var(") && !GENERIC_FONTS.has(first.toLowerCase()) && /^[\p{L}\p{N} ]+$/u.test(first)) {
      families.push(first);
    }
  }
  return families;
}

/**
 * Normaliza `#abc`/`#aabbcc` a `#AABBCC`.
 * @param value Hex con o sin canal alfa.
 */
function normalizeHex(value: string): string | null {
  const hex = value.replace("#", "");
  if (hex.length === 3 || hex.length === 4) return `#${[...hex.slice(0, 3)].map((c) => c + c).join("")}`.toUpperCase();
  if (hex.length === 6 || hex.length === 8) return `#${hex.slice(0, 6)}`.toUpperCase();
  return null;
}

/**
 * Saturación y luminosidad aproximadas (HSL) de un color.
 * @param hex `#RRGGBB`.
 */
function hsl(hex: string): { s: number; l: number } {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const s = max === min ? 0 : (max - min) / (1 - Math.abs(2 * l - 1));
  return { s, l };
}

/**
 * Colores de marca más frecuentes del CSS: primero los saturados, luego un
 * neutro oscuro si existe. Ignora blancos, negros puros y grises claros.
 * @param css Hojas de estilo concatenadas.
 * @param limit Máximo de colores.
 */
export function dominantColors(css: string, limit: number): string[] {
  const counts = new Map<string, number>();
  for (const match of css.matchAll(/#[0-9a-fA-F]{3,8}\b/g)) {
    const hex = normalizeHex(match[0]);
    if (hex) counts.set(hex, (counts.get(hex) ?? 0) + 1);
  }
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([hex]) => hex);
  const vivid = ranked.filter((hex) => {
    const { s, l } = hsl(hex);
    return s > 0.25 && l > 0.12 && l < 0.9;
  });
  const dark = ranked.find((hex) => {
    const { s, l } = hsl(hex);
    return l > 0.02 && l < 0.25 && s <= 0.25;
  });
  return [...vivid, ...(dark ? [dark] : [])].slice(0, limit);
}

/**
 * Convierte un número de precio JSON-LD a número.
 * @param value Precio como texto o número.
 */
function parsePrice(value: unknown): number | null {
  const number = typeof value === "number" ? value : typeof value === "string" ? Number(value.replace(/[^\d.]/g, "")) : NaN;
  return Number.isFinite(number) && number >= 0 ? number : null;
}

/** Recorre JSON-LD (objetos, arrays, `@graph`, `ItemList`) buscando nodos. */
function walkJsonLd(node: unknown, visit: (item: Record<string, unknown>) => void, depth = 0): void {
  if (depth > 6 || !node || typeof node !== "object") return;
  if (Array.isArray(node)) return node.forEach((child) => walkJsonLd(child, visit, depth + 1));
  const item = node as Record<string, unknown>;
  visit(item);
  for (const key of ["@graph", "itemListElement", "item", "hasVariant"]) {
    if (item[key]) walkJsonLd(item[key], visit, depth + 1);
  }
}

const typeIs = (item: Record<string, unknown>, type: string) =>
  item["@type"] === type || (Array.isArray(item["@type"]) && item["@type"].includes(type));

const firstString = (value: unknown): string | null => {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return firstString(value[0]);
  if (value && typeof value === "object" && "url" in value) return firstString((value as { url: unknown }).url);
  return null;
};

/**
 * Producto normalizado desde un nodo JSON-LD `Product`.
 * @param item Nodo.
 * @param base URL de la página.
 */
function productFromJsonLd(item: Record<string, unknown>, base: string): ScrapedProduct | null {
  const title = clean(typeof item.name === "string" ? item.name : null);
  if (!title) return null;
  const offers = Array.isArray(item.offers) ? item.offers[0] : item.offers;
  const offer = (offers && typeof offers === "object" ? offers : {}) as Record<string, unknown>;
  const currency = typeof offer.priceCurrency === "string" && /^[A-Z]{3}$/.test(offer.priceCurrency) ? offer.priceCurrency : null;
  return {
    title: title.slice(0, 200),
    description: clean(typeof item.description === "string" ? item.description : null)?.slice(0, 2000) ?? null,
    price: parsePrice(offer.price ?? offer.lowPrice),
    currency,
    url: absoluteUrl(firstString(item.url) ?? firstString(offer.url), base),
    imageUrl: absoluteUrl(firstString(item.image), base),
  };
}

/**
 * Analiza una página HTML.
 * @param html Documento.
 * @param url URL final (tras redirecciones).
 */
export function extractPage(html: string, url: string): PageSignals {
  const $ = cheerio.load(html);
  const meta = (selector: string) => clean($(selector).attr("content"));
  const products: ScrapedProduct[] = [];
  const logoCandidates: string[] = [];

  $('script[type="application/ld+json"]').each((_, element) => {
    try {
      walkJsonLd(JSON.parse($(element).text()), (item) => {
        if (typeIs(item, "Product")) {
          const product = productFromJsonLd(item, url);
          if (product) products.push(product);
        }
        if ((typeIs(item, "Organization") || typeIs(item, "Brand")) && item.logo) {
          const logo = absoluteUrl(firstString(item.logo), url);
          if (logo) logoCandidates.push(logo);
        }
      });
    } catch {
      // JSON-LD inválido: se ignora el bloque.
    }
  });

  $("img").each((_, element) => {
    const img = $(element);
    const hint = `${img.attr("class") ?? ""} ${img.attr("id") ?? ""} ${img.attr("alt") ?? ""} ${img.attr("src") ?? ""}`.toLowerCase();
    const inHeader = img.closest("header, nav, [class*=header], [class*=navbar]").length > 0;
    if (hint.includes("logo") || (inHeader && img.closest("a[href='/'], a[href='./']").length > 0)) {
      const src = absoluteUrl(img.attr("src") ?? img.attr("data-src"), url);
      if (src) logoCandidates.push(src);
    }
  });
  const touchIcon = absoluteUrl($('link[rel="apple-touch-icon"]').attr("href"), url);
  if (touchIcon) logoCandidates.push(touchIcon);

  const stylesheets: string[] = [];
  const fonts: string[] = [];
  $('link[rel="stylesheet"]').each((_, element) => {
    const href = absoluteUrl($(element).attr("href"), url);
    if (!href) return;
    const families = googleFontFamilies(href);
    if (families.length > 0) fonts.push(...families);
    else stylesheets.push(href);
  });
  const inlineCss = [$("style").text(), $("[style]").map((_, element) => $(element).attr("style")).get().join(";")].join("\n");
  for (const match of inlineCss.matchAll(/@import\s+url\(["']?([^"')]+)/g)) fonts.push(...googleFontFamilies(match[1]!));

  const links = $("a[href]")
    .map((_, element) => absoluteUrl($(element).attr("href"), url))
    .get()
    .filter((link): link is string => Boolean(link));

  $("script, style, noscript, svg, iframe, template").remove();
  const text = clean($("main").text() || $("body").text())?.slice(0, PAGE_TEXT_MAX_CHARS) ?? "";

  return {
    url,
    title: clean($("title").first().text()),
    description: meta('meta[name="description"]') ?? meta('meta[property="og:description"]'),
    siteName: meta('meta[property="og:site_name"]'),
    ogImage: absoluteUrl(meta('meta[property="og:image"]'), url),
    themeColor: normalizeHex(meta('meta[name="theme-color"]') ?? "") ?? null,
    language: clean($("html").attr("lang")),
    logoCandidates: [...new Set(logoCandidates)],
    stylesheets: [...new Set(stylesheets)],
    inlineCss,
    fonts: [...new Set(fonts)],
    text,
    links: [...new Set(links)],
    products,
  };
}

/**
 * Productos de `/products.json` de Shopify.
 * @param json Respuesta parseada.
 * @param origin Origen de la tienda.
 * @param limit Máximo de productos.
 */
export function shopifyProducts(json: unknown, origin: string, limit: number): ScrapedProduct[] {
  const list = (json as { products?: unknown[] })?.products;
  if (!Array.isArray(list)) return [];
  return list.slice(0, limit).flatMap((raw) => {
    const item = raw as { title?: unknown; body_html?: unknown; handle?: unknown; variants?: { price?: unknown }[]; images?: { src?: unknown }[] };
    const title = clean(typeof item.title === "string" ? item.title : null);
    if (!title) return [];
    const description = typeof item.body_html === "string" ? clean(cheerio.load(item.body_html).text()) : null;
    return [
      {
        title: title.slice(0, 200),
        description: description?.slice(0, 2000) ?? null,
        price: parsePrice(item.variants?.[0]?.price),
        currency: null,
        url: typeof item.handle === "string" ? absoluteUrl(`/products/${item.handle}`, origin) : null,
        imageUrl: absoluteUrl(firstString(item.images?.[0]?.src), origin),
      },
    ];
  });
}
