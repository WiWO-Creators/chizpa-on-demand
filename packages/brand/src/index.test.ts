/**
 * Integración contra Postgres real: perfil de marca y recálculo del score.
 * Se omite sin `TEST_DATABASE_URL`.
 */
import { createDb, schema, type Database } from "@chizpa/db";
import { DNA_SCORE_WEIGHTS, PERFECT_PRODUCT_IMAGES } from "@chizpa/shared";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadBrandProfile, refreshDnaScore } from "./index";

const dbUrl = process.env.TEST_DATABASE_URL;

describe.skipIf(!dbUrl)("brand", () => {
  let db: Database;
  let brandId: string;
  const teamId = crypto.randomUUID();

  beforeAll(async () => {
    db = createDb(dbUrl, { max: 5 });
    await db.insert(schema.organization).values({ id: teamId, name: "Marca", slug: `brand-${teamId}` });
    const [brand] = await db.insert(schema.brands).values({ teamId, name: "Marca" }).returning({ id: schema.brands.id });
    brandId = brand!.id;
  });

  afterAll(async () => {
    await db.delete(schema.organization).where(eq(schema.organization.id, teamId));
    await db.$client.end();
  });

  it("crea la fila de DNA si falta y parte en score 0", async () => {
    const profile = await loadBrandProfile(db, brandId);
    expect(profile.dna.brandId).toBe(brandId);
    expect(await refreshDnaScore(db, brandId)).toBe(0);
  });

  it("suma colores, fuentes y textos al score guardado", async () => {
    await db.insert(schema.brandColors).values({ brandId, hex: "#C8102E", position: 0 });
    await db.insert(schema.brandFonts).values({ brandId, role: "heading", googleFontName: "Inter" });
    await db.update(schema.brandDna).set({ toneOfVoice: "Cercano" }).where(eq(schema.brandDna.brandId, brandId));
    const expected = DNA_SCORE_WEIGHTS.colors + DNA_SCORE_WEIGHTS.fonts + DNA_SCORE_WEIGHTS.toneOfVoice;
    expect(await refreshDnaScore(db, brandId)).toBe(expected);
    const [row] = await db.select({ score: schema.brands.dnaScore }).from(schema.brands).where(eq(schema.brands.id, brandId));
    expect(row?.score).toBe(expected);
  });

  it("suma el producto perfecto solo desde el umbral de imágenes", async () => {
    const base = DNA_SCORE_WEIGHTS.colors + DNA_SCORE_WEIGHTS.fonts + DNA_SCORE_WEIGHTS.toneOfVoice;
    const images = (count: number) => Array.from({ length: count }, (_, i) => `p/${i}.png`);
    const [product] = await db
      .insert(schema.brandProducts)
      .values({ brandId, title: "Latte", images: images(PERFECT_PRODUCT_IMAGES - 1) })
      .returning({ id: schema.brandProducts.id });
    expect((await loadBrandProfile(db, brandId)).hasPerfectProduct).toBe(false);
    expect(await refreshDnaScore(db, brandId)).toBe(base + DNA_SCORE_WEIGHTS.products);

    await db
      .update(schema.brandProducts)
      .set({ images: images(PERFECT_PRODUCT_IMAGES) })
      .where(eq(schema.brandProducts.id, product!.id));
    expect((await loadBrandProfile(db, brandId)).hasPerfectProduct).toBe(true);
    expect(await refreshDnaScore(db, brandId)).toBe(
      base + DNA_SCORE_WEIGHTS.products + DNA_SCORE_WEIGHTS.perfectProduct,
    );
  });

  it("falla con marca inexistente", async () => {
    await expect(loadBrandProfile(db, crypto.randomUUID())).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
