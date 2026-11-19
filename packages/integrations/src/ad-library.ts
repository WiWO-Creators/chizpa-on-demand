/**
 * Biblioteca de anuncios de Meta: buscar anunciantes (páginas de Facebook) y
 * leer sus anuncios activos. En desarrollo y pruebas se usa un proveedor falso
 * determinista que no sale a internet.
 */
import { createHash } from "node:crypto";
import { SocialProviderError } from "./social";

/** Página de Facebook que se puede seguir como competidor. */
export interface Advertiser {
  pageId: string;
  name: string;
  category: string | null;
  pageUrl: string | null;
  imageUrl: string | null;
  instagramUsername: string | null;
  instagramFollowers: number | null;
  facebookFollowers: number | null;
}

/** Anuncio activo de un anunciante. */
export interface LibraryAd {
  externalId: string;
  pageName: string;
  body: string | null;
  headline: string | null;
  ctaText: string | null;
  /** Imágenes públicas del creativo; vacío si la fuente no las entrega. */
  imageUrls: string[];
  videoUrl: string | null;
  /** Ficha del anuncio en la biblioteca de Meta. */
  snapshotUrl: string | null;
  startedAt: Date | null;
}

export interface AdLibraryProvider {
  name: "fake" | "meta";
  searchAdvertisers(query: string, signal?: AbortSignal): Promise<Advertiser[]>;
  activeAds(pageId: string, signal?: AbortSignal): Promise<LibraryAd[]>;
}

/** Cuántos anunciantes devuelve una búsqueda. */
export const ADVERTISER_SEARCH_LIMIT = 8;
/** Cuántos anuncios activos se guardan por competidor. */
export const COMPETITOR_ADS_LIMIT = 24;

const DAY_MS = 86_400_000;
const FAKE_SUFFIXES = ["", " Chile", " México", " España", " Store"];
const FAKE_CATEGORIES = ["Marca", "Tienda", "Cafetería", "Comercio minorista", "Empresa local"];
const FAKE_CTAS = ["Comprar", "Más información", "Pedir ahora", "Registrarte"];

/**
 * Número estable a partir de un texto.
 * @param value Texto.
 */
function seed(value: string): number {
  return createHash("sha256").update(value).digest().readUInt32BE(0);
}

/**
 * Proveedor falso: anunciantes derivados de la búsqueda y anuncios fijos por
 * página. Sin imágenes: el worker genera una vista previa de muestra.
 */
export function createFakeAdLibrary(): AdLibraryProvider {
  return {
    name: "fake",
    async searchAdvertisers(query) {
      const base = query.trim();
      if (!base) return [];
      return FAKE_SUFFIXES.map((suffix, index) => {
        const name = `${base}${suffix}`;
        const n = seed(name);
        const handle = name.toLowerCase().replace(/[^a-z0-9]+/g, "");
        return {
          pageId: String(100_000_000 + (n % 900_000_000)),
          name,
          category: FAKE_CATEGORIES[index % FAKE_CATEGORIES.length]!,
          pageUrl: `https://www.facebook.com/${handle}`,
          imageUrl: null,
          instagramUsername: handle,
          instagramFollowers: 1_000 + (n % 2_000_000),
          facebookFollowers: 500 + ((n >>> 3) % 4_000_000),
        };
      });
    },
    async activeAds(pageId) {
      const n = seed(pageId);
      const count = 3 + (n % 4);
      return Array.from({ length: count }, (_, index) => ({
        externalId: `${pageId}-${index + 1}`,
        pageName: `Anunciante ${pageId.slice(-4)}`,
        body: `Oferta de temporada ${index + 1}: lo que tus clientes buscan, a un clic.`,
        headline: `Novedad ${index + 1}`,
        ctaText: FAKE_CTAS[(n + index) % FAKE_CTAS.length]!,
        imageUrls: [],
        videoUrl: null,
        snapshotUrl: null,
        startedAt: new Date(Date.now() - (2 + ((n >>> index) % 60)) * DAY_MS),
      }));
    },
  };
}

interface MetaOptions {
  accessToken: string;
  baseUrl: string;
  timeoutMs: number;
  /** Países de alcance (ISO-2) que se consultan en la biblioteca. */
  countries: string[];
}

interface GraphPage {
  id: string;
  name: string;
  category?: string;
  link?: string;
  followers_count?: number;
  picture?: { data?: { url?: string } };
  instagram_business_account?: { username?: string; followers_count?: number };
}

interface GraphAd {
  id: string;
  page_name?: string;
  ad_creative_bodies?: string[];
  ad_creative_link_titles?: string[];
  ad_snapshot_url?: string;
  ad_delivery_start_time?: string;
}

/**
 * Biblioteca de anuncios de Meta (Graph API `ads_archive`). La API no entrega
 * las imágenes del creativo: la tarjeta enlaza a la ficha del anuncio.
 * @param options Token, URL base, timeout y países.
 */
export function createMetaAdLibrary(options: MetaOptions): AdLibraryProvider {
  async function get<T>(path: string, params: Record<string, string>, signal?: AbortSignal): Promise<T> {
    const url = new URL(`${options.baseUrl}${path}`);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    const timeout = AbortSignal.timeout(options.timeoutMs);
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${options.accessToken}` },
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!response.ok) {
      const detail = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
      throw new SocialProviderError(detail?.error?.message ?? `Meta respondió ${response.status}`, response.status);
    }
    return (await response.json()) as T;
  }

  return {
    name: "meta",
    async searchAdvertisers(query, signal) {
      const fields = "id,name,category,link,followers_count,picture{url},instagram_business_account{username,followers_count}";
      const { data } = await get<{ data: GraphPage[] }>("/pages/search", { q: query, fields, limit: String(ADVERTISER_SEARCH_LIMIT) }, signal);
      return data.map((page) => ({
        pageId: page.id,
        name: page.name,
        category: page.category ?? null,
        pageUrl: page.link ?? `https://www.facebook.com/${page.id}`,
        imageUrl: page.picture?.data?.url ?? null,
        instagramUsername: page.instagram_business_account?.username ?? null,
        instagramFollowers: page.instagram_business_account?.followers_count ?? null,
        facebookFollowers: page.followers_count ?? null,
      }));
    },
    async activeAds(pageId, signal) {
      const params = {
        search_page_ids: pageId,
        ad_active_status: "ACTIVE",
        ad_reached_countries: JSON.stringify(options.countries),
        fields: "id,page_name,ad_creative_bodies,ad_creative_link_titles,ad_snapshot_url,ad_delivery_start_time",
        limit: String(COMPETITOR_ADS_LIMIT),
      };
      const { data } = await get<{ data: GraphAd[] }>("/ads_archive", params, signal);
      return data.map((ad) => ({
        externalId: ad.id,
        pageName: ad.page_name ?? "",
        body: ad.ad_creative_bodies?.[0] ?? null,
        headline: ad.ad_creative_link_titles?.[0] ?? null,
        ctaText: null,
        imageUrls: [],
        videoUrl: null,
        snapshotUrl: ad.ad_snapshot_url ?? null,
        startedAt: ad.ad_delivery_start_time ? new Date(ad.ad_delivery_start_time) : null,
      }));
    },
  };
}
