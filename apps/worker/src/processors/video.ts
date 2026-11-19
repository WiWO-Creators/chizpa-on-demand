/** Generación de un video: proveedor → R2 (MP4 + portada) → asset `ready`. */
import { generateVideo, VIDEO_ASPECT_RATIOS, VIDEO_DURATIONS, type VideoAspectRatio, type VideoDuration } from "@chizpa/ai";
import { schema } from "@chizpa/db";
import type { VideoJob } from "@chizpa/jobs";
import { assetKey } from "@chizpa/storage";
import { and, eq } from "drizzle-orm";
import type { WorkerDeps } from "../deps";
import { runGeneration } from "./generation";

const { creativeAssets } = schema;

/**
 * Normaliza el formato y la duración del job a los valores soportados.
 * @param job Job de video.
 */
export function videoFormat(job: VideoJob): { aspectRatio: VideoAspectRatio; durationSeconds: VideoDuration } {
  const aspectRatio = (VIDEO_ASPECT_RATIOS as readonly string[]).includes(job.aspectRatio) ? (job.aspectRatio as VideoAspectRatio) : "9:16";
  const durationSeconds = (VIDEO_DURATIONS as readonly number[]).includes(job.durationSeconds) ? (job.durationSeconds as VideoDuration) : 5;
  return { aspectRatio, durationSeconds };
}

/**
 * Descarga la imagen inicial (de la misma marca) para image-to-video.
 * @param deps Dependencias.
 * @param job Job con el id de la imagen.
 * @throws Error si la imagen no existe o no está lista.
 */
async function loadStartImage(deps: WorkerDeps, job: VideoJob): Promise<Uint8Array | undefined> {
  if (!job.imageAssetId) return undefined;
  const [row] = await deps.db
    .select({ fileKey: creativeAssets.fileKey })
    .from(creativeAssets)
    .where(and(eq(creativeAssets.id, job.imageAssetId), eq(creativeAssets.brandId, job.brandId), eq(creativeAssets.assetType, "image")));
  if (!row?.fileKey) throw new Error("La imagen inicial no está disponible.");
  return deps.storage.get(row.fileKey);
}

/**
 * Procesa un job de `generate.video`.
 * @param deps Dependencias.
 * @param job Datos del job.
 * @param signal Cancelación del worker.
 */
export async function processVideo(deps: WorkerDeps, job: VideoJob, signal?: AbortSignal): Promise<void> {
  const { aspectRatio, durationSeconds } = videoFormat(job);
  await runGeneration(deps, job, async (asset) => {
    const image = await loadStartImage(deps, job);
    const video = await generateVideo(deps.ai, { prompt: job.prompt, aspectRatio, durationSeconds, image }, signal);
    const fileKey = assetKey(job.brandId, asset.id, "original.mp4");
    const thumbKey = assetKey(job.brandId, asset.id, "thumb.webp");
    await deps.storage.put(fileKey, video.bytes, video.mime);
    await deps.storage.put(thumbKey, video.poster, "image/webp");
    const durationMs = Math.round(video.durationSeconds * 1000);
    await deps.db
      .update(creativeAssets)
      .set({ status: "ready", fileKey, thumbKey, mime: video.mime, width: video.width, height: video.height, aspectRatio, durationMs, error: null })
      .where(eq(creativeAssets.id, asset.id));
    return {
      url: await deps.storage.url(fileKey),
      thumbUrl: await deps.storage.url(thumbKey),
      width: video.width,
      height: video.height,
      aspectRatio,
      durationMs,
    };
  });
}
