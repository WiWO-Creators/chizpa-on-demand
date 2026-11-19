/** Cierre de un carrusel cuando termina (o falla) una de sus slides. */
import { settleCarousel } from "@chizpa/db";
import type { ImageJob } from "@chizpa/jobs";
import { notifyAsset, type WorkerDeps } from "../deps";
import { snapshotOf } from "./generation";

/**
 * Resuelve el carrusel de la slide y actualiza su widget si cambió de estado.
 * @param deps Dependencias.
 * @param job Job de la slide; sin `carousel` no hace nada.
 */
export async function finishCarouselSlide(deps: WorkerDeps, job: ImageJob): Promise<void> {
  if (!job.carousel) return;
  const carousel = await settleCarousel(deps.db, job.carousel.assetId);
  if (!carousel) return;
  const extra =
    carousel.status === "ready" && carousel.thumbKey
      ? { url: await deps.storage.url(carousel.thumbKey), thumbUrl: await deps.storage.url(carousel.thumbKey), width: carousel.width ?? undefined, height: carousel.height ?? undefined }
      : { error: "generation_failed" };
  await notifyAsset(deps, job.carousel, snapshotOf(carousel, extra));
}
