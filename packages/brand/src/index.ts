/**
 * Perfil de marca compartido por la app y el worker: lectura del Brand DNA
 * completo y recálculo del Brand DNA Score tras cada escritura.
 */
import { type Database, schema } from "@chizpa/db";
import { AppError, computeDnaScore, PERFECT_PRODUCT_IMAGES } from "@chizpa/shared";
import { asc, count, eq, sql } from "drizzle-orm";

const { brands, brandDna, brandColors, brandFonts, brandProducts } = schema;

export type BrandRow = typeof brands.$inferSelect;
export type BrandDnaRow = typeof brandDna.$inferSelect;

export interface BrandProfile {
  brand: BrandRow;
  dna: BrandDnaRow;
  colors: { id: string; hex: string; usage: string | null }[];
  fonts: { heading: string | null; body: string | null };
  productCount: number;
  /** Algún producto con al menos `PERFECT_PRODUCT_IMAGES` imágenes. */
  hasPerfectProduct: boolean;
}

/**
 * Brand DNA completo de una marca; crea la fila de DNA si falta.
 * @param db Conexión.
 * @param brandId Marca (acceso ya validado por el llamador).
 * @throws AppError NOT_FOUND si la marca no existe.
 */
export async function loadBrandProfile(db: Database, brandId: string): Promise<BrandProfile> {
  const [brand] = await db.select().from(brands).where(eq(brands.id, brandId));
  if (!brand) throw new AppError("NOT_FOUND", "Marca no encontrada.");
  await db.insert(brandDna).values({ brandId }).onConflictDoNothing();
  const [[dna], colors, fontRows, [products]] = await Promise.all([
    db.select().from(brandDna).where(eq(brandDna.brandId, brandId)),
    db
      .select({ id: brandColors.id, hex: brandColors.hex, usage: brandColors.usage })
      .from(brandColors)
      .where(eq(brandColors.brandId, brandId))
      .orderBy(asc(brandColors.position)),
    db.select().from(brandFonts).where(eq(brandFonts.brandId, brandId)),
    db
      .select({
        value: count(),
        perfect: sql<boolean>`coalesce(bool_or(jsonb_array_length(${brandProducts.images}) >= ${PERFECT_PRODUCT_IMAGES}), false)`,
      })
      .from(brandProducts)
      .where(eq(brandProducts.brandId, brandId)),
  ]);
  const font = (role: "heading" | "body") => fontRows.find((row) => row.role === role)?.googleFontName ?? null;
  return {
    brand,
    dna: dna!,
    colors,
    fonts: { heading: font("heading"), body: font("body") },
    productCount: products?.value ?? 0,
    hasPerfectProduct: products?.perfect ?? false,
  };
}

/**
 * Recalcula y guarda el Brand DNA Score.
 * @param db Conexión.
 * @param brandId Marca.
 * @returns Score nuevo (0–100).
 */
export async function refreshDnaScore(db: Database, brandId: string): Promise<number> {
  const { brand, dna, colors, fonts, productCount, hasPerfectProduct } = await loadBrandProfile(db, brandId);
  const score = computeDnaScore({
    description: brand.description,
    websiteUrl: brand.websiteUrl,
    logoKey: brand.logoKey,
    colorCount: colors.length,
    fontCount: Number(Boolean(fonts.heading)) + Number(Boolean(fonts.body)),
    productCount,
    hasPerfectProduct,
    toneOfVoice: dna.toneOfVoice,
    targetAudience: dna.targetAudience,
    idealCustomer: dna.idealCustomer,
    whatYouSell: dna.whatYouSell,
    uniqueSellingPoints: dna.uniqueSellingPoints,
    painPoints: dna.painPoints,
    keywords: dna.keywords,
  });
  await db.update(brands).set({ dnaScore: score }).where(eq(brands.id, brandId));
  return score;
}
