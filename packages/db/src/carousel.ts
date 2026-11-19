/**
 * Estado de un carrusel a partir de sus slides: lo usan el agente (carrusel
 * armado solo con imágenes existentes) y el worker (al terminar cada slide).
 */
import { and, asc, eq, ne } from "drizzle-orm";
import type { Database } from "./client";
import { carouselSlides, creativeAssets } from "./schema/assets";

type AssetRow = typeof creativeAssets.$inferSelect;

/**
 * Marca el carrusel `ready` si todas sus slides están listas (con la portada y
 * medidas de la primera) o `failed` si alguna falló. No toca carruseles ya
 * resueltos.
 * @param db Conexión.
 * @param carouselId Asset de tipo `carousel`.
 * @returns La fila actualizada, o `null` si sigue pendiente o ya estaba resuelto.
 */
export async function settleCarousel(db: Database, carouselId: string): Promise<AssetRow | null> {
  const slides = await db
    .select({ status: creativeAssets.status, fileKey: creativeAssets.fileKey, thumbKey: creativeAssets.thumbKey, mime: creativeAssets.mime, width: creativeAssets.width, height: creativeAssets.height })
    .from(carouselSlides)
    .innerJoin(creativeAssets, eq(creativeAssets.id, carouselSlides.imageAssetId))
    .where(eq(carouselSlides.assetId, carouselId))
    .orderBy(asc(carouselSlides.position));
  if (slides.length === 0) return null;
  const pending = and(eq(creativeAssets.id, carouselId), ne(creativeAssets.status, "ready"), ne(creativeAssets.status, "failed"));
  if (slides.some((slide) => slide.status === "failed")) {
    const [failed] = await db.update(creativeAssets).set({ status: "failed", error: "Falló una de las slides" }).where(pending).returning();
    return failed ?? null;
  }
  if (slides.some((slide) => slide.status !== "ready")) return null;
  const cover = slides[0]!;
  const [ready] = await db
    .update(creativeAssets)
    .set({ status: "ready", fileKey: cover.fileKey, thumbKey: cover.thumbKey, mime: cover.mime, width: cover.width, height: cover.height, error: null })
    .where(pending)
    .returning();
  return ready ?? null;
}
