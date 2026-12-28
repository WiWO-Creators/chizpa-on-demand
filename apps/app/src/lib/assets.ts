import "server-only";
import { schema } from "@chizpa/db";
import type { AssetSnapshot } from "@chizpa/shared";
import { and, desc, eq, isNotNull, isNull, lt, type SQL } from "drizzle-orm";
import { z } from "zod";
import { db } from "./db";
import { storage } from "./storage";

const { creativeAssets } = schema;

export const ASSET_TYPES = ["image", "carousel", "video", "email", "blog"] as const;
export const ASSETS_PAGE_SIZE = 30;
const MAX_PAGE_SIZE = 60;

export const assetListSchema = z.object({
  type: z.enum(ASSET_TYPES).optional(),
  view: z.enum(["all", "favorites", "trash"]).default("all"),
  status: z.enum(["ready"]).optional(),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(ASSETS_PAGE_SIZE),
});
export type AssetListFilter = z.infer<typeof assetListSchema>;

export interface AssetView extends AssetSnapshot {
  prompt: string | null;
  isFavourite: boolean;
  createdAt: string;
  deletedAt: string | null;
}

type AssetRow = typeof creativeAssets.$inferSelect;

/**
 * Convierte una fila en la vista del cliente con URLs de visualización.
 * @param row Asset.
 */
export async function toAssetView(row: AssetRow): Promise<AssetView> {
  const files = storage();
  return {
    id: row.id,
    type: row.assetType,
    status: row.status,
    title: row.title ?? undefined,
    url: row.fileKey ? await files.url(row.fileKey) : undefined,
    thumbUrl: row.thumbKey ? await files.url(row.thumbKey) : undefined,
    width: row.width ?? undefined,
    height: row.height ?? undefined,
    aspectRatio: row.aspectRatio ?? undefined,
    error: row.error ?? undefined,
    prompt: row.prompt,
    isFavourite: row.isFavourite,
    createdAt: row.createdAt.toISOString(),
    deletedAt: row.deletedAt?.toISOString() ?? null,
  };
}

/** Condiciones SQL del filtro (la marca ya está validada). */
function filterConditions(brandId: string, filter: AssetListFilter): SQL[] {
  const conditions = [eq(creativeAssets.brandId, brandId), eq(creativeAssets.isLibraryVisible, true)];
  conditions.push(filter.view === "trash" ? isNotNull(creativeAssets.deletedAt) : isNull(creativeAssets.deletedAt));
  if (filter.view === "favorites") conditions.push(eq(creativeAssets.isFavourite, true));
  if (filter.type) conditions.push(eq(creativeAssets.assetType, filter.type));
  if (filter.status) conditions.push(eq(creativeAssets.status, filter.status));
  // Los ids son UUID v7: ordenarlos equivale a ordenar por fecha de creación.
  if (filter.cursor) conditions.push(lt(creativeAssets.id, filter.cursor));
  return conditions;
}

/**
 * Página de assets de la marca, del más nuevo al más viejo.
 * @param brandId Marca (acceso ya validado).
 * @param filter Tipo, vista, estado y cursor.
 * @returns Assets y cursor de la página siguiente (`null` al final).
 */
export async function listAssets(brandId: string, filter: AssetListFilter): Promise<{ assets: AssetView[]; nextCursor: string | null }> {
  const rows = await db
    .select()
    .from(creativeAssets)
    .where(and(...filterConditions(brandId, filter)))
    .orderBy(desc(creativeAssets.id))
    .limit(filter.limit + 1);
  const page = rows.slice(0, filter.limit);
  return { assets: await Promise.all(page.map(toAssetView)), nextCursor: rows.length > filter.limit ? page.at(-1)!.id : null };
}
