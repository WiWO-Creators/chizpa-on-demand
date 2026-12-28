/** Generación, AI UGC, subtítulos, recorte y doblaje de video: proveedor → R2 (MP4 + portada) → asset `ready`. */
import {
  captionVideo,
  describeVideo,
  type GeneratedVideo,
  generateUgcVideo,
  generateVideo,
  isTranslationLanguage,
  translateVideo,
  VIDEO_ASPECT_RATIOS,
  VIDEO_DURATIONS,
  type VideoAspectRatio,
  type VideoDuration,
} from "@chizpa/ai";
import { schema } from "@chizpa/db";
import type { VideoCaptionsJob, VideoGenerateJob, VideoJob, VideoTranslateJob, VideoTrimJob, VideoUgcJob } from "@chizpa/jobs";
import { UGC_ASPECT_RATIOS, UGC_DURATIONS, type UgcAspectRatio, ugcActor } from "@chizpa/shared";
import { assetKey } from "@chizpa/storage";
import { and, eq } from "drizzle-orm";
import type { WorkerDeps } from "../deps";
import { runGeneration } from "./generation";
import { trimVideoBytes } from "./video-edit";

const { creativeAssets } = schema;

/**
 * Normaliza el formato y la duración del job a los valores soportados.
 * @param job Job de video.
 */
export function videoFormat(job: VideoGenerateJob): { aspectRatio: VideoAspectRatio; durationSeconds: VideoDuration } {
  const aspectRatio = (VIDEO_ASPECT_RATIOS as readonly string[]).includes(job.aspectRatio) ? (job.aspectRatio as VideoAspectRatio) : "9:16";
  const durationSeconds = (VIDEO_DURATIONS as readonly number[]).includes(job.durationSeconds) ? (job.durationSeconds as VideoDuration) : 5;
  return { aspectRatio, durationSeconds };
}

/**
 * Descarga una imagen de la misma marca (imagen inicial o producto).
 * @param deps Dependencias.
 * @param brandId Marca del job.
 * @param assetId Imagen pedida, si hay.
 * @param missing Mensaje si no está disponible.
 * @throws Error si la imagen no existe, es de otra marca o no está lista.
 */
async function loadBrandImage(deps: WorkerDeps, brandId: string, assetId: string | null, missing: string): Promise<Uint8Array | undefined> {
  if (!assetId) return undefined;
  const [row] = await deps.db
    .select({ fileKey: creativeAssets.fileKey })
    .from(creativeAssets)
    .where(and(eq(creativeAssets.id, assetId), eq(creativeAssets.brandId, brandId), eq(creativeAssets.assetType, "image")));
  if (!row?.fileKey) throw new Error(missing);
  return deps.storage.get(row.fileKey);
}

/**
 * Genera un video AI UGC con un actor del catálogo.
 * @param deps Dependencias.
 * @param job Job de UGC.
 * @param signal Cancelación.
 * @throws Error si el actor, el formato o el producto no son válidos.
 */
async function ugcVideo(deps: WorkerDeps, job: VideoUgcJob, signal?: AbortSignal) {
  const actor = ugcActor(job.actorId);
  if (!actor) throw new Error(`Actor desconocido: ${job.actorId}`);
  const aspectRatio = (UGC_ASPECT_RATIOS as readonly string[]).includes(job.aspectRatio) ? (job.aspectRatio as UgcAspectRatio) : "9:16";
  const durationSeconds = (UGC_DURATIONS as readonly number[]).includes(job.durationSeconds) ? job.durationSeconds : 8;
  const product = await loadBrandImage(deps, job.brandId, job.productAssetId, "La imagen del producto no está disponible.");
  const video = await generateUgcVideo(deps.ai, { actor: actor.description, script: job.script, aspectRatio, durationSeconds, product }, signal);
  return storeVideo(deps, job, video, aspectRatio);
}

/**
 * Sube el MP4 y su portada y deja el asset listo.
 * @param deps Dependencias.
 * @param job Job de video.
 * @param video Resultado del proveedor.
 * @param aspectRatio Formato a registrar.
 * @returns Snapshot para el widget.
 */
async function storeVideo(deps: WorkerDeps, job: VideoJob, video: GeneratedVideo, aspectRatio: string | null) {
  const fileKey = assetKey(job.brandId, job.assetId, "original.mp4");
  const thumbKey = assetKey(job.brandId, job.assetId, "thumb.webp");
  await deps.storage.put(fileKey, video.bytes, video.mime);
  await deps.storage.put(thumbKey, video.poster, "image/webp");
  const durationMs = Math.round(video.durationSeconds * 1000);
  await deps.db
    .update(creativeAssets)
    .set({ status: "ready", fileKey, thumbKey, mime: video.mime, width: video.width, height: video.height, aspectRatio, durationMs, error: null })
    .where(eq(creativeAssets.id, job.assetId));
  return {
    url: await deps.storage.url(fileKey),
    thumbUrl: await deps.storage.url(thumbKey),
    width: video.width,
    height: video.height,
    aspectRatio: aspectRatio ?? undefined,
    durationMs,
  };
}

/**
 * Dobla un video listo de la misma marca.
 * @param deps Dependencias.
 * @param job Job de traducción.
 * @param signal Cancelación.
 * @throws Error si el video de origen o el idioma no son válidos.
 */
async function dubVideo(deps: WorkerDeps, job: VideoTranslateJob, signal?: AbortSignal) {
  if (!isTranslationLanguage(job.language)) throw new Error(`Idioma no soportado: ${job.language}`);
  const source = await loadBrandVideo(deps, job.brandId, job.sourceAssetId);
  const video = await translateVideo(deps.ai, { ...source, language: job.language }, signal);
  return storeVideo(deps, job, video, source.aspectRatio);
}

/**
 * Agrega subtítulos a un video listo de la misma marca.
 * @param deps Dependencias.
 * @param job Job de subtítulos.
 * @param signal Cancelación.
 * @throws Error si el video de origen no está disponible.
 */
async function captionBrandVideo(deps: WorkerDeps, job: VideoCaptionsJob, signal?: AbortSignal) {
  const source = await loadBrandVideo(deps, job.brandId, job.sourceAssetId);
  const video = await captionVideo(deps.ai, { ...source, language: job.language }, signal);
  return storeVideo(deps, job, video, source.aspectRatio);
}

/**
 * Recorta un video listo de la misma marca con ffmpeg y crea el asset nuevo.
 * @param deps Dependencias.
 * @param job Job de recorte.
 * @param signal Cancelación.
 * @throws Error si el video de origen no está disponible o el tramo es inválido.
 */
async function trimBrandVideo(deps: WorkerDeps, job: VideoTrimJob, signal?: AbortSignal) {
  const source = await loadBrandVideo(deps, job.brandId, job.sourceAssetId);
  const config = deps.ai.video;
  const trimmed = await trimVideoBytes(config.ffmpegPath, await source.loadSource(), job.startSeconds, job.endSeconds, signal);
  return storeVideo(deps, job, await describeVideo(config, trimmed, signal), source.aspectRatio);
}

/**
 * Ubica un video de origen de la misma marca para el proveedor.
 * @param deps Dependencias.
 * @param brandId Marca del job.
 * @param assetId Video de origen.
 * @returns URL firmada, descarga diferida y formato.
 * @throws Error si el video no existe, es de otra marca o no tiene archivo.
 */
async function loadBrandVideo(deps: WorkerDeps, brandId: string, assetId: string) {
  const [source] = await deps.db
    .select({ fileKey: creativeAssets.fileKey, aspectRatio: creativeAssets.aspectRatio })
    .from(creativeAssets)
    .where(and(eq(creativeAssets.id, assetId), eq(creativeAssets.brandId, brandId), eq(creativeAssets.assetType, "video")));
  const fileKey = source?.fileKey;
  if (!fileKey) throw new Error("El video de origen no está disponible.");
  return { videoUrl: await deps.storage.url(fileKey), loadSource: () => deps.storage.get(fileKey), aspectRatio: source.aspectRatio };
}

/**
 * Procesa un job de `generate.video`.
 * @param deps Dependencias.
 * @param job Datos del job.
 * @param signal Cancelación del worker.
 */
export async function processVideo(deps: WorkerDeps, job: VideoJob, signal?: AbortSignal): Promise<void> {
  if (job.kind === "translate") {
    await runGeneration(deps, job, () => dubVideo(deps, job, signal));
    return;
  }
  if (job.kind === "ugc") {
    await runGeneration(deps, job, () => ugcVideo(deps, job, signal));
    return;
  }
  if (job.kind === "captions") {
    await runGeneration(deps, job, () => captionBrandVideo(deps, job, signal));
    return;
  }
  if (job.kind === "trim") {
    await runGeneration(deps, job, () => trimBrandVideo(deps, job, signal));
    return;
  }
  const { aspectRatio, durationSeconds } = videoFormat(job);
  await runGeneration(deps, job, async () => {
    const image = await loadBrandImage(deps, job.brandId, job.imageAssetId, "La imagen inicial no está disponible.");
    const lastImage = image ? await loadBrandImage(deps, job.brandId, job.lastImageAssetId ?? null, "La imagen final no está disponible.") : undefined;
    const video = await generateVideo(deps.ai, { prompt: job.prompt, aspectRatio, durationSeconds, image, lastImage }, signal);
    return storeVideo(deps, job, video, aspectRatio);
  });
}
