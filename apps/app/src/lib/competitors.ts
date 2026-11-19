import "server-only";
import { schema } from "@chizpa/db";
import { getCompetitorAd, listCompetitorAds } from "@chizpa/publishing";
import { AppError, UPLOAD_TYPES, type UploadMime } from "@chizpa/shared";
import { assetKey } from "@chizpa/storage";
import { and, asc, eq, isNotNull } from "drizzle-orm";
import { isUuid } from "./access";
import { db } from "./db";
import { storage } from "./storage";

const { brandCompetitors, competitorAds, creativeAssets } = schema;
/** Anuncios que se muestran a la vez en la galería. */
const GALLERY_LIMIT = 120;
const DAY_MS = 86_400_000;

/** Columnas expuestas a la UI. */
const competitorColumns = {
  id: brandCompetitors.id,
  name: brandCompetitors.name,
  description: brandCompetitors.description,
  facebookPageId: brandCompetitors.facebookPageId,
  facebookPageImageUrl: brandCompetitors.facebookPageImageUrl,
  instagramUsername: brandCompetitors.instagramUsername,
  instagramFollowers: brandCompetitors.instagramFollowers,
  facebookFollowers: brandCompetitors.facebookFollowers,
  adsScrapeStatus: brandCompetitors.adsScrapeStatus,
  adsScrapeError: brandCompetitors.adsScrapeError,
  adsScrapedAt: brandCompetitors.adsScrapedAt,
};

/**
 * Competidores de una marca en orden de alta.
 * @param brandId Marca ya autorizada.
 */
export async function listCompetitors(brandId: string) {
  return db
    .select(competitorColumns)
    .from(brandCompetitors)
    .where(eq(brandCompetitors.brandId, brandId))
    .orderBy(asc(brandCompetitors.createdAt));
}
export type CompetitorView = Awaited<
  ReturnType<typeof listCompetitors>
>[number];

/**
 * Quita un competidor, sus anuncios guardados (en cascada) y sus vistas previas.
 * @param brandId Marca ya autorizada.
 * @param competitorId Competidor.
 * @throws AppError NOT_FOUND si no es de la marca.
 */
export async function deleteCompetitor(
  brandId: string,
  competitorId: string,
): Promise<void> {
  if (!isUuid(competitorId))
    throw new AppError("NOT_FOUND", "Competidor no encontrado.");
  const previews = await db
    .select({ key: competitorAds.previewKey })
    .from(competitorAds)
    .innerJoin(
      brandCompetitors,
      eq(brandCompetitors.id, competitorAds.competitorId),
    )
    .where(
      and(
        eq(competitorAds.competitorId, competitorId),
        eq(brandCompetitors.brandId, brandId),
        isNotNull(competitorAds.previewKey),
      ),
    );
  const deleted = await db
    .delete(brandCompetitors)
    .where(
      and(
        eq(brandCompetitors.id, competitorId),
        eq(brandCompetitors.brandId, brandId),
      ),
    )
    .returning({ id: brandCompetitors.id });
  if (deleted.length === 0)
    throw new AppError("NOT_FOUND", "Competidor no encontrado.");
  const keys = previews.map((row) => row.key!);
  if (keys.length)
    await storage()
      .remove(keys)
      .catch(() => undefined);
}

/**
 * Anuncios de la competencia listos para la galería, con la vista previa
 * firmada y los días que lleva activo cada uno.
 * @param brandId Marca ya autorizada.
 * @param competitorId Filtra por competidor (`null` = todos).
 * @param now Momento de referencia.
 * @throws AppError NOT_FOUND si el filtro no es un UUID.
 */
export async function listCompetitorAdViews(
  brandId: string,
  competitorId: string | null,
  now = new Date(),
) {
  if (competitorId && !isUuid(competitorId))
    throw new AppError("NOT_FOUND", "Competidor no encontrado.");
  const files = storage();
  const rows = await listCompetitorAds(
    db,
    brandId,
    competitorId,
    GALLERY_LIMIT,
  );
  return Promise.all(
    rows.map(async ({ ad, competitor }) => ({
      id: ad.id,
      competitorId: competitor.id,
      competitorName: competitor.name,
      competitorImageUrl: competitor.imageUrl,
      pageName: ad.pageName,
      body: ad.body,
      headline: ad.linkTitle,
      ctaText: ad.ctaText,
      previewUrl: ad.previewKey ? await files.url(ad.previewKey) : null,
      snapshotUrl: ad.snapshotUrl,
      runningDays: ad.startedAt
        ? Math.max(
            0,
            Math.floor((now.getTime() - ad.startedAt.getTime()) / DAY_MS),
          )
        : null,
    })),
  );
}
export type CompetitorAdView = Awaited<
  ReturnType<typeof listCompetitorAdViews>
>[number];

/**
 * Copia la vista previa de un anuncio de la competencia a un asset de imagen
 * de la marca, para adjuntarlo al chat y pedir una versión propia.
 * @param brand Marca y equipo.
 * @param userId Usuario.
 * @param adId Anuncio.
 * @returns Id del asset nuevo y nombre del competidor.
 * @throws AppError NOT_FOUND si el anuncio no es de la marca; VALIDATION si no tiene vista previa.
 */
export async function cloneCompetitorAd(
  brand: { id: string; teamId: string },
  userId: string,
  adId: string,
): Promise<{ assetId: string; competitorName: string }> {
  if (!isUuid(adId)) throw new AppError("NOT_FOUND", "Anuncio no encontrado.");
  const { ad, competitorName } = await getCompetitorAd(db, brand.id, adId);
  const files = storage();
  const object = ad.previewKey ? await files.head(ad.previewKey) : null;
  const type = object?.contentType
    ? UPLOAD_TYPES[object.contentType as UploadMime]
    : undefined;
  if (!object || type?.assetType !== "image")
    throw new AppError("VALIDATION", "Este anuncio no tiene vista previa.", {
      reason: "noPreview",
    });
  const [asset] = await db
    .insert(creativeAssets)
    .values({
      brandId: brand.id,
      teamId: brand.teamId,
      createdBy: userId,
      assetType: "image",
      status: "processing",
      title: `${competitorName} · ${ad.linkTitle ?? ad.pageName ?? ""}`.trim(),
      generationMethod: "competitor_ad",
      generationParams: { competitorAdId: ad.id },
    })
    .returning({ id: creativeAssets.id });
  const fileKey = assetKey(brand.id, asset!.id, `original.${type.extension}`);
  try {
    await files.put(
      fileKey,
      await files.get(ad.previewKey!),
      object.contentType!,
    );
  } catch (error) {
    await db.delete(creativeAssets).where(eq(creativeAssets.id, asset!.id));
    throw error;
  }
  await db
    .update(creativeAssets)
    .set({ status: "ready", fileKey, mime: object.contentType })
    .where(eq(creativeAssets.id, asset!.id));
  return { assetId: asset!.id, competitorName };
}
