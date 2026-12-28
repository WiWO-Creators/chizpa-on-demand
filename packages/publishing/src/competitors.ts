/**
 * Competidores seguidos en la biblioteca de anuncios y sus anuncios activos.
 * El agente guarda los anunciantes elegidos y encola la lectura; el worker
 * reemplaza los anuncios de cada competidor; la app los lista.
 *
 * Lectura: idle | done | failed ──save/refresh──▶ running ──(worker)──▶ done | failed
 */
import { type Database, schema } from "@chizpa/db";
import { type AdvertiserInput, AppError, MAX_COMPETITORS } from "@chizpa/shared";
import { and, asc, desc, eq, isNotNull, isNull, lt, notInArray, or, sql } from "drizzle-orm";

const { brandCompetitors, competitorAds } = schema;

export type CompetitorRow = typeof brandCompetitors.$inferSelect;
export type CompetitorAdRow = typeof competitorAds.$inferSelect;

/** Anuncio ya normalizado por el worker, con la vista previa en el bucket. */
export interface StoredCompetitorAd {
  externalId: string;
  pageName: string;
  body: string | null;
  linkTitle: string | null;
  ctaText: string | null;
  imageUrls: string[];
  videoUrl: string | null;
  previewKey: string | null;
  snapshotUrl: string | null;
  startedAt: Date | null;
}

/**
 * Guarda los anunciantes elegidos (o actualiza los ya seguidos por página) y
 * los deja en lectura.
 * @param db Conexión.
 * @param brandId Marca ya autorizada.
 * @param advertisers Anunciantes validados.
 * @returns Competidores guardados, en el orden recibido.
 * @throws AppError QUOTA_EXCEEDED si se supera el máximo por marca.
 */
export async function saveAdvertisers(db: Database, brandId: string, advertisers: AdvertiserInput[]): Promise<CompetitorRow[]> {
  return db.transaction(async (tx) => {
    const existing = await tx
      .select({ id: brandCompetitors.id, pageId: brandCompetitors.facebookPageId })
      .from(brandCompetitors)
      .where(eq(brandCompetitors.brandId, brandId));
    const byPage = new Map(existing.filter((row) => row.pageId).map((row) => [row.pageId!, row.id]));
    const fresh = advertisers.filter((advertiser) => !byPage.has(advertiser.pageId));
    if (existing.length + new Set(fresh.map((advertiser) => advertiser.pageId)).size > MAX_COMPETITORS) {
      throw new AppError("QUOTA_EXCEEDED", "Llegaste al máximo de competidores.");
    }
    const saved: CompetitorRow[] = [];
    for (const advertiser of advertisers) {
      const values = {
        name: advertiser.name,
        description: advertiser.category,
        isUserAdded: true,
        facebookPageId: advertiser.pageId,
        facebookPageUrl: advertiser.pageUrl,
        facebookPageImageUrl: advertiser.imageUrl,
        instagramUsername: advertiser.instagramUsername,
        instagramFollowers: advertiser.instagramFollowers,
        facebookFollowers: advertiser.facebookFollowers,
        adsScrapeStatus: "running" as const,
        adsScrapeError: null,
      };
      const id = byPage.get(advertiser.pageId);
      const [row] = id
        ? await tx.update(brandCompetitors).set(values).where(eq(brandCompetitors.id, id)).returning()
        : await tx.insert(brandCompetitors).values({ brandId, ...values }).returning();
      byPage.set(advertiser.pageId, row!.id);
      saved.push(row!);
    }
    return saved;
  });
}

/**
 * Deja un competidor con página en lectura para volver a leer sus anuncios.
 * @param db Conexión.
 * @param brandId Marca ya autorizada.
 * @param competitorId Competidor.
 * @throws AppError NOT_FOUND si no es de la marca; VALIDATION si no tiene página.
 */
export async function startCompetitorScrape(db: Database, brandId: string, competitorId: string): Promise<CompetitorRow> {
  const [current] = await db
    .select()
    .from(brandCompetitors)
    .where(and(eq(brandCompetitors.id, competitorId), eq(brandCompetitors.brandId, brandId)));
  if (!current) throw new AppError("NOT_FOUND", "Competidor no encontrado.");
  if (!current.facebookPageId) throw new AppError("VALIDATION", "El competidor no tiene página de Facebook.", { reason: "noPage" });
  const [row] = await db
    .update(brandCompetitors)
    .set({ adsScrapeStatus: "running", adsScrapeError: null })
    .where(eq(brandCompetitors.id, competitorId))
    .returning();
  return row!;
}

/**
 * Competidor que el worker debe leer, o `null` si ya no existe.
 * @param db Conexión.
 * @param competitorId Competidor.
 */
export async function getCompetitor(db: Database, competitorId: string): Promise<CompetitorRow | null> {
  const [row] = await db.select().from(brandCompetitors).where(eq(brandCompetitors.id, competitorId));
  return row ?? null;
}

/**
 * Reemplaza los anuncios activos de un competidor y cierra la lectura.
 * @param db Conexión.
 * @param competitorId Competidor.
 * @param ads Anuncios leídos ahora.
 * @param now Momento de la lectura.
 * @returns Claves de vistas previas de anuncios que dejaron de circular, para borrarlas del bucket.
 */
export async function replaceCompetitorAds(db: Database, competitorId: string, ads: StoredCompetitorAd[], now = new Date()): Promise<string[]> {
  return db.transaction(async (tx) => {
    const keep = ads.map((ad) => ad.externalId);
    const gone = await tx
      .delete(competitorAds)
      .where(and(eq(competitorAds.competitorId, competitorId), keep.length ? notInArray(competitorAds.externalId, keep) : undefined))
      .returning({ previewKey: competitorAds.previewKey });
    for (const ad of ads) {
      const values = { ...ad, previewImageUrl: ad.imageUrls[0] ?? null };
      await tx
        .insert(competitorAds)
        .values({ competitorId, ...values })
        .onConflictDoUpdate({ target: [competitorAds.competitorId, competitorAds.externalId], set: values });
    }
    await tx
      .update(brandCompetitors)
      .set({ adsScrapeStatus: "done", adsScrapeError: null, adsScrapedAt: now })
      .where(eq(brandCompetitors.id, competitorId));
    return gone.flatMap((row) => (row.previewKey ? [row.previewKey] : []));
  });
}

/**
 * Marca la lectura como fallida conservando los anuncios anteriores.
 * @param db Conexión.
 * @param competitorId Competidor.
 * @param error Motivo legible.
 */
export async function failCompetitorScrape(db: Database, competitorId: string, error: string): Promise<void> {
  await db.update(brandCompetitors).set({ adsScrapeStatus: "failed", adsScrapeError: error }).where(eq(brandCompetitors.id, competitorId));
}

/**
 * Competidores con página cuya última lectura es anterior a `before` o que
 * nunca terminaron una (incluye lecturas trabadas), para la sincronización
 * diaria. Releer es idempotente.
 * @param db Conexión.
 * @param before Corte.
 * @param limit Máximo por pasada.
 */
export async function competitorsToSync(db: Database, before: Date, limit: number): Promise<CompetitorRow[]> {
  return db
    .select()
    .from(brandCompetitors)
    .where(and(isNotNull(brandCompetitors.facebookPageId), or(lt(brandCompetitors.adsScrapedAt, before), isNull(brandCompetitors.adsScrapedAt))))
    .orderBy(sql`${brandCompetitors.adsScrapedAt} asc nulls first`)
    .limit(limit);
}

/**
 * Anuncios de los competidores de una marca, del que lleva más tiempo activo
 * al más nuevo (lo que más dura suele ser lo que funciona).
 * @param db Conexión.
 * @param brandId Marca ya autorizada.
 * @param competitorId Filtra por competidor.
 * @param limit Máximo de anuncios.
 */
export async function listCompetitorAds(db: Database, brandId: string, competitorId: string | null, limit: number) {
  return db
    .select({ ad: competitorAds, competitor: { id: brandCompetitors.id, name: brandCompetitors.name, imageUrl: brandCompetitors.facebookPageImageUrl } })
    .from(competitorAds)
    .innerJoin(brandCompetitors, eq(brandCompetitors.id, competitorAds.competitorId))
    .where(and(eq(brandCompetitors.brandId, brandId), competitorId ? eq(competitorAds.competitorId, competitorId) : undefined))
    .orderBy(asc(competitorAds.startedAt), desc(competitorAds.createdAt))
    .limit(limit);
}

/**
 * Un anuncio de un competidor de la marca.
 * @param db Conexión.
 * @param brandId Marca ya autorizada.
 * @param adId Anuncio.
 * @throws AppError NOT_FOUND si no existe o es de otra marca.
 */
export async function getCompetitorAd(db: Database, brandId: string, adId: string) {
  const [row] = await db
    .select({ ad: competitorAds, competitorName: brandCompetitors.name })
    .from(competitorAds)
    .innerJoin(brandCompetitors, eq(brandCompetitors.id, competitorAds.competitorId))
    .where(and(eq(competitorAds.id, adId), eq(brandCompetitors.brandId, brandId)));
  if (!row) throw new AppError("NOT_FOUND", "Anuncio no encontrado.");
  return row;
}
