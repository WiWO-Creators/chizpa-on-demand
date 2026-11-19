/**
 * Anuncios de la competencia: lee los anuncios activos de cada competidor en
 * la biblioteca de Meta y guarda una copia de la vista previa en el bucket
 * (las URLs de Meta caducan en horas).
 */
import { fakeImage } from "@chizpa/ai";
import { COMPETITOR_ADS_LIMIT, type LibraryAd } from "@chizpa/integrations";
import { type CompetitorRow, competitorsToSync, failCompetitorScrape, getCompetitor, replaceCompetitorAds, type StoredCompetitorAd } from "@chizpa/publishing";
import type { WorkerDeps } from "../deps";

/** Sincronización diaria (cron con segundos), de madrugada en UTC. */
export const COMPETITORS_SYNC_SCHEDULE = "0 40 7 * * *";
/** Antigüedad a partir de la cual se vuelve a leer un competidor. */
const STALE_MS = 20 * 3_600_000;
/** Competidores por pasada de la sincronización diaria. */
const SYNC_BATCH = 50;
/** Límites para descargar una vista previa. */
const PREVIEW_LIMITS = { maxBytes: 8 * 1024 * 1024, timeoutMs: 15_000, accept: ["image/jpeg", "image/png", "image/webp", "image/gif"] };
const EXTENSIONS: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif" };

/**
 * Lee los anuncios de un competidor y reemplaza los guardados.
 * @param deps Dependencias.
 * @param competitorId Competidor.
 * @param now Momento de referencia.
 */
export async function scrapeCompetitor(deps: WorkerDeps, competitorId: string, now: Date = new Date()): Promise<void> {
  const competitor = await getCompetitor(deps.db, competitorId);
  if (!competitor?.facebookPageId) return;
  try {
    const ads = (await deps.adLibrary.activeAds(competitor.facebookPageId)).slice(0, COMPETITOR_ADS_LIMIT);
    const stored: StoredCompetitorAd[] = [];
    for (const ad of ads) stored.push({ ...toStored(ad), previewKey: await storePreview(deps, competitor, ad) });
    const gone = await replaceCompetitorAds(deps.db, competitor.id, stored, now);
    if (gone.length) await deps.storage.remove(gone).catch((error) => deps.log.warn({ err: error, competitorId }, "no se borraron vistas previas viejas"));
    deps.log.info({ competitorId, ads: stored.length }, "anuncios de competidor leídos");
  } catch (error) {
    deps.log.warn({ err: error, competitorId }, "falló la lectura de anuncios del competidor");
    await failCompetitorScrape(deps.db, competitor.id, "No pudimos leer los anuncios de esta página. Intenta más tarde.");
  }
}

/**
 * Relee los competidores cuya última lectura quedó vieja. Uno que falla no
 * frena a los demás (cada uno registra su propio error).
 * @param deps Dependencias.
 * @param now Momento de referencia.
 */
export async function syncCompetitors(deps: WorkerDeps, now: Date = new Date()): Promise<void> {
  const due = await competitorsToSync(deps.db, new Date(now.getTime() - STALE_MS), SYNC_BATCH);
  for (const competitor of due) await scrapeCompetitor(deps, competitor.id, now);
}

/**
 * Columnas guardadas de un anuncio de la biblioteca.
 * @param ad Anuncio leído.
 */
function toStored(ad: LibraryAd): Omit<StoredCompetitorAd, "previewKey"> {
  return {
    externalId: ad.externalId,
    pageName: ad.pageName,
    body: ad.body,
    linkTitle: ad.headline,
    ctaText: ad.ctaText,
    imageUrls: ad.imageUrls,
    videoUrl: ad.videoUrl,
    snapshotUrl: ad.snapshotUrl,
    startedAt: ad.startedAt,
  };
}

/**
 * Copia la vista previa al bucket. Con el proveedor falso genera una de
 * muestra; si la descarga falla el anuncio queda sin vista previa.
 * @param deps Dependencias.
 * @param competitor Competidor dueño.
 * @param ad Anuncio.
 * @returns Clave en el bucket o `null`.
 */
async function storePreview(deps: WorkerDeps, competitor: CompetitorRow, ad: LibraryAd): Promise<string | null> {
  const base = `brands/${competitor.brandId}/competitors/${competitor.id}/${ad.externalId.replace(/[^\w-]/g, "_")}`;
  try {
    const image = await previewBytes(deps, ad);
    if (!image) return null;
    const key = `${base}.${EXTENSIONS[image.mime] ?? "img"}`;
    await deps.storage.put(key, image.bytes, image.mime);
    return key;
  } catch (error) {
    deps.log.warn({ err: error, externalId: ad.externalId }, "no se pudo copiar la vista previa");
    return null;
  }
}

/**
 * Bytes de la vista previa de un anuncio.
 * @param deps Dependencias.
 * @param ad Anuncio.
 * @throws ScrapeError si la descarga falla.
 */
async function previewBytes(deps: WorkerDeps, ad: LibraryAd): Promise<{ bytes: Uint8Array; mime: string } | null> {
  const url = ad.imageUrls[0];
  if (url) {
    const resource = await deps.fetcher.get(url, PREVIEW_LIMITS);
    return { bytes: resource.body, mime: resource.contentType.split(";")[0]!.trim() };
  }
  if (deps.adLibrary.name !== "fake") return null;
  const image = await fakeImage({ prompt: ad.headline ?? ad.pageName, aspectRatio: "1:1" });
  return { bytes: image.bytes, mime: image.mime };
}
