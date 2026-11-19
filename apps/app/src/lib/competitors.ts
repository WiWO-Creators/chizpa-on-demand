import "server-only";
import { schema } from "@chizpa/db";
import { AppError, type CompetitorInput } from "@chizpa/shared";
import { and, asc, eq } from "drizzle-orm";
import { isUuid } from "./access";
import { db } from "./db";

const { brandCompetitors } = schema;

/** Columnas expuestas a la UI. */
const competitorColumns = {
  id: brandCompetitors.id,
  name: brandCompetitors.name,
  domain: brandCompetitors.domain,
  description: brandCompetitors.description,
  isUserAdded: brandCompetitors.isUserAdded,
  facebookPageUrl: brandCompetitors.facebookPageUrl,
  facebookPageImageUrl: brandCompetitors.facebookPageImageUrl,
  instagramUsername: brandCompetitors.instagramUsername,
  adsScrapeStatus: brandCompetitors.adsScrapeStatus,
  adsScrapedAt: brandCompetitors.adsScrapedAt,
};

/** Máximo de competidores por marca. */
export const MAX_COMPETITORS = 20;

/**
 * Competidores de una marca en orden de alta.
 * @param brandId Marca ya autorizada.
 */
export async function listCompetitors(brandId: string) {
  return db.select(competitorColumns).from(brandCompetitors).where(eq(brandCompetitors.brandId, brandId)).orderBy(asc(brandCompetitors.createdAt));
}
export type CompetitorView = Awaited<ReturnType<typeof listCompetitors>>[number];

/**
 * Agrega un competidor elegido por el usuario.
 * @param brandId Marca ya autorizada.
 * @param input Datos validados.
 * @throws AppError QUOTA_EXCEEDED al superar el máximo.
 */
export async function createCompetitor(brandId: string, input: CompetitorInput): Promise<CompetitorView> {
  const current = await db.$count(brandCompetitors, eq(brandCompetitors.brandId, brandId));
  if (current >= MAX_COMPETITORS) throw new AppError("QUOTA_EXCEEDED", "Llegaste al máximo de competidores.");
  const [row] = await db
    .insert(brandCompetitors)
    .values({ brandId, ...input, domain: input.domain?.toLowerCase() ?? null, isUserAdded: true })
    .returning(competitorColumns);
  return row!;
}

/**
 * Edita un competidor de la marca.
 * @param brandId Marca ya autorizada.
 * @param competitorId Competidor.
 * @param input Campos parciales validados.
 * @throws AppError NOT_FOUND si no es de la marca.
 */
export async function updateCompetitor(brandId: string, competitorId: string, input: Partial<CompetitorInput>): Promise<CompetitorView> {
  if (!isUuid(competitorId)) throw new AppError("NOT_FOUND", "Competidor no encontrado.");
  const [row] = await db
    .update(brandCompetitors)
    .set({ ...input, domain: input.domain === undefined ? undefined : (input.domain?.toLowerCase() ?? null) })
    .where(and(eq(brandCompetitors.id, competitorId), eq(brandCompetitors.brandId, brandId)))
    .returning(competitorColumns);
  if (!row) throw new AppError("NOT_FOUND", "Competidor no encontrado.");
  return row;
}

/**
 * Quita un competidor (y sus anuncios guardados, en cascada).
 * @param brandId Marca ya autorizada.
 * @param competitorId Competidor.
 * @throws AppError NOT_FOUND si no es de la marca.
 */
export async function deleteCompetitor(brandId: string, competitorId: string): Promise<void> {
  if (!isUuid(competitorId)) throw new AppError("NOT_FOUND", "Competidor no encontrado.");
  const deleted = await db
    .delete(brandCompetitors)
    .where(and(eq(brandCompetitors.id, competitorId), eq(brandCompetitors.brandId, brandId)))
    .returning({ id: brandCompetitors.id });
  if (deleted.length === 0) throw new AppError("NOT_FOUND", "Competidor no encontrado.");
}
