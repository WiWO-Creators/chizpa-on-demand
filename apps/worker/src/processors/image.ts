/** Generación de una imagen: proveedor → R2 (original + miniatura) → asset `ready`. */
import { ASPECT_RATIOS, type AspectRatio, generateImages, labMaxPriceMilli, labPricing, resolveLabCreditUsd, thumbnail } from "@chizpa/ai";
import { schema } from "@chizpa/db";
import type { ImageJob } from "@chizpa/jobs";
import { assetKey } from "@chizpa/storage";
import { and, eq, inArray } from "drizzle-orm";
import type { WorkerDeps } from "../deps";
import { finishCarouselSlide } from "./carousel";
import { runGeneration } from "./generation";

const { creativeAssets, creditReservations } = schema;
const MAX_REFERENCES = 4;
const EXTENSIONS: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };

/**
 * Descarga las imágenes de referencia de la misma marca.
 * @param deps Dependencias.
 * @param job Job con los ids.
 */
async function loadReferences(deps: WorkerDeps, job: ImageJob): Promise<Uint8Array[]> {
  const ids = job.referenceAssetIds.slice(0, MAX_REFERENCES);
  if (ids.length === 0) return [];
  const rows = await deps.db
    .select({ fileKey: creativeAssets.fileKey })
    .from(creativeAssets)
    .where(and(inArray(creativeAssets.id, ids), eq(creativeAssets.brandId, job.brandId), eq(creativeAssets.assetType, "image")));
  const keys = rows.map((row) => row.fileKey).filter((key): key is string => Boolean(key));
  return Promise.all(keys.map((key) => deps.storage.get(key)));
}

/**
 * Guardia de margen de Lab: el precio máximo (millicréditos de Lab) que deja el margen mínimo
 * sobre lo que se reservó al usuario, con el USD por crédito del modelo que publica el catálogo de Lab.
 * Solo aplica si Lab es el proveedor de imágenes.
 * @param deps Dependencias.
 * @param job Job con la reserva.
 * @param signal Cancelación del worker.
 * @returns Máximo en millicréditos, o `undefined` si el proveedor no es Lab.
 * @throws Error si falta la reserva (no se genera sin poder cobrar).
 */
async function labPriceGuard(deps: WorkerDeps, job: ImageJob, signal?: AbortSignal): Promise<number | undefined> {
  if (deps.ai.fake || deps.ai.image.provider !== "lab") return undefined;
  const [reservation] = await deps.db.select({ amount: creditReservations.amountHundredths }).from(creditReservations).where(eq(creditReservations.id, job.reservationId));
  if (!reservation) throw new Error("No se encontró la reserva de créditos del job; no se genera con Lab sin poder cobrar.");
  const pricing = labPricing();
  return labMaxPriceMilli(reservation.amount, pricing, await resolveLabCreditUsd(pricing, deps.ai.image.model, signal));
}

/**
 * Procesa un job de `generate.image`.
 * @param deps Dependencias.
 * @param job Datos del job.
 * @param signal Cancelación del worker.
 */
export async function processImage(deps: WorkerDeps, job: ImageJob, signal?: AbortSignal): Promise<void> {
  const aspectRatio: AspectRatio = (ASPECT_RATIOS as readonly string[]).includes(job.aspectRatio) ? (job.aspectRatio as AspectRatio) : "1:1";
  await runGeneration(deps, job, async (asset) => {
    const references = await loadReferences(deps, job);
    // Lab: llave de idempotencia = reserva (estable entre reintentos de la cola), referencia = asset.
    const lab = { idempotencyKey: job.reservationId, externalRef: asset.id, maxLabPriceMilli: await labPriceGuard(deps, job, signal) };
    const [image] = await generateImages(deps.ai, { prompt: job.prompt, aspectRatio, references, ...lab }, 1, signal);
    if (!image) throw new Error("El proveedor no devolvió imágenes.");
    const fileKey = assetKey(job.brandId, asset.id, `original.${EXTENSIONS[image.mime] ?? "png"}`);
    const thumbKey = assetKey(job.brandId, asset.id, "thumb.webp");
    await deps.storage.put(fileKey, image.bytes, image.mime);
    await deps.storage.put(thumbKey, await thumbnail(image.bytes), "image/webp");
    await deps.db
      .update(creativeAssets)
      .set({ status: "ready", fileKey, thumbKey, mime: image.mime, width: image.width, height: image.height, aspectRatio, error: null })
      .where(eq(creativeAssets.id, asset.id));
    return { url: await deps.storage.url(fileKey), thumbUrl: await deps.storage.url(thumbKey), width: image.width, height: image.height, aspectRatio };
  });
  await finishCarouselSlide(deps, job);
}
