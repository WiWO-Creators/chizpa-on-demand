import "server-only";
import { loadBrandProfile, refreshDnaScore } from "@chizpa/brand";
import { schema } from "@chizpa/db";
import {
  AppError,
  BRAND_IMAGE_TYPES,
  dnaSignals,
  type BrandColorsInput,
  type BrandDnaInput,
  type BrandFontsInput,
  type BrandImagePurpose,
  type BrandImageUpload,
  type Pillar,
} from "@chizpa/shared";
import { brandImageKey } from "@chizpa/storage";
import { and, eq } from "drizzle-orm";
import { isUuid } from "./access";
import { db } from "./db";
import { storage } from "./storage";

const { brands, brandDna, brandColors, brandFonts, brandPillars, uploads } = schema;

/**
 * URL visible de una imagen guardada: las externas (research) se usan tal cual,
 * las del bucket se firman.
 * @param entry Clave del bucket o URL https.
 */
export async function imageUrl(entry: string): Promise<string> {
  return entry.startsWith("https://") ? entry : storage().url(entry);
}

/**
 * Brand DNA completo para la vista y el onboarding.
 * @param brandId Marca ya autorizada.
 */
export async function brandDnaView(brandId: string) {
  const profile = await loadBrandProfile(db, brandId);
  const { brand, dna, colors, fonts, productCount, hasPerfectProduct } = profile;
  const pillarRows = await db.select({ pillar: brandPillars.pillar }).from(brandPillars).where(eq(brandPillars.brandId, brandId));
  const signals = dnaSignals({
    ...dna,
    description: brand.description,
    websiteUrl: brand.websiteUrl,
    logoKey: brand.logoKey,
    colorCount: colors.length,
    fontCount: Number(Boolean(fonts.heading)) + Number(Boolean(fonts.body)),
    productCount,
    hasPerfectProduct,
  });
  return {
    brand: {
      id: brand.id,
      name: brand.name,
      description: brand.description,
      websiteUrl: brand.websiteUrl,
      contentLanguage: brand.contentLanguage,
      logoUrl: brand.logoKey ? await imageUrl(brand.logoKey) : null,
      dnaScore: brand.dnaScore,
      researchStatus: brand.researchStatus,
      researchError: brand.researchError,
      onboardingStep: brand.onboardingStep,
    },
    dna: { ...dna, brandId: undefined, createdAt: undefined, updatedAt: undefined },
    colors: colors.map(({ hex, usage }) => ({ hex, usage })),
    fonts,
    pillars: pillarRows.map((row) => row.pillar),
    productCount,
    signals,
  };
}
export type BrandDnaView = Awaited<ReturnType<typeof brandDnaView>>;

/**
 * Guarda campos de voz, audiencia y estrategia y recalcula el score.
 * @param brandId Marca ya autorizada.
 * @param input Campos parciales validados.
 * @returns Score nuevo.
 */
export async function saveDna(brandId: string, input: BrandDnaInput): Promise<number> {
  if (Object.keys(input).length > 0) {
    await db.update(brandDna).set(input).where(eq(brandDna.brandId, brandId));
  }
  return refreshDnaScore(db, brandId);
}

/**
 * Reemplaza la paleta completa respetando el orden recibido.
 * @param brandId Marca ya autorizada.
 * @param input Colores validados.
 * @returns Score nuevo.
 */
export async function replaceColors(brandId: string, input: BrandColorsInput): Promise<number> {
  await db.transaction(async (tx) => {
    await tx.delete(brandColors).where(eq(brandColors.brandId, brandId));
    if (input.colors.length === 0) return;
    await tx.insert(brandColors).values(
      input.colors.map((color, position) => ({ brandId, hex: color.hex.toUpperCase(), usage: color.usage ?? null, position })),
    );
  });
  return refreshDnaScore(db, brandId);
}

/**
 * Guarda las fuentes de títulos y cuerpo; `null` borra el rol.
 * @param brandId Marca ya autorizada.
 * @param input Fuentes validadas (Google Fonts).
 * @returns Score nuevo.
 */
export async function saveFonts(brandId: string, input: BrandFontsInput): Promise<number> {
  for (const role of ["heading", "body"] as const) {
    const name = input[role];
    if (name === undefined) continue;
    if (name === null) {
      await db.delete(brandFonts).where(and(eq(brandFonts.brandId, brandId), eq(brandFonts.role, role)));
      continue;
    }
    await db
      .insert(brandFonts)
      .values({ brandId, role, googleFontName: name })
      .onConflictDoUpdate({ target: [brandFonts.brandId, brandFonts.role], set: { googleFontName: name, customFontId: null } });
  }
  return refreshDnaScore(db, brandId);
}

/**
 * Reemplaza los pilares de crecimiento elegidos.
 * @param brandId Marca ya autorizada.
 * @param pillars Pilares (vacío = «aún no sé»).
 */
export async function savePillars(brandId: string, pillars: Pillar[]): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.delete(brandPillars).where(eq(brandPillars.brandId, brandId));
    if (pillars.length > 0) await tx.insert(brandPillars).values([...new Set(pillars)].map((pillar) => ({ brandId, pillar })));
  });
}

/**
 * Registra la subida de una imagen de marca y firma la URL de PUT.
 * @param brand Marca ya autorizada.
 * @param userId Usuario.
 * @param request Propósito, nombre, tipo y tamaño validados.
 */
export async function createBrandImageUpload(brand: { id: string; teamId: string }, userId: string, request: BrandImageUpload) {
  const uploadId = crypto.randomUUID();
  const fileKey = brandImageKey(brand.id, uploadId, BRAND_IMAGE_TYPES[request.mime]);
  await db.insert(uploads).values({
    id: uploadId,
    teamId: brand.teamId,
    brandId: brand.id,
    userId,
    purpose: request.purpose,
    fileKey,
    fileName: request.fileName,
    mime: request.mime,
    size: request.size,
  });
  return { uploadId, uploadUrl: await storage().uploadUrl(fileKey, request.mime) };
}

/**
 * Verifica que la imagen subida llegó al bucket con el tipo y tamaño
 * declarados y la marca como lista. Idempotente para subidas ya confirmadas.
 * @param brandId Marca dueña.
 * @param uploadId Subida.
 * @param purpose Propósito esperado.
 * @returns Clave del archivo en el bucket.
 * @throws AppError NOT_FOUND si la subida no es de la marca; VALIDATION si el archivo no coincide.
 */
export async function confirmBrandImage(brandId: string, uploadId: string, purpose: BrandImagePurpose): Promise<string> {
  if (!isUuid(uploadId)) throw new AppError("NOT_FOUND", "Imagen no encontrada.");
  const [upload] = await db.select().from(uploads).where(eq(uploads.id, uploadId)).limit(1);
  if (!upload || upload.brandId !== brandId || upload.purpose !== purpose) throw new AppError("NOT_FOUND", "Imagen no encontrada.");
  if (upload.status === "ready") return upload.fileKey;
  if (upload.status === "rejected") throw new AppError("VALIDATION", "La imagen fue rechazada.");

  const object = await storage().head(upload.fileKey);
  if (!object) throw new AppError("VALIDATION", "La imagen no llegó al almacenamiento.");
  if (object.size > upload.size || object.contentType !== upload.mime) {
    await db.update(uploads).set({ status: "rejected" }).where(eq(uploads.id, uploadId));
    await storage().remove([upload.fileKey]);
    throw new AppError("VALIDATION", "La imagen no coincide con lo declarado.");
  }
  await db.update(uploads).set({ status: "ready", size: object.size }).where(eq(uploads.id, uploadId));
  return upload.fileKey;
}

/**
 * Asigna como logo una imagen subida y confirmada.
 * @param brandId Marca ya autorizada.
 * @param uploadId Subida con propósito `logo`.
 * @returns URL firmada del logo y score nuevo.
 */
export async function setLogo(brandId: string, uploadId: string) {
  const logoKey = await confirmBrandImage(brandId, uploadId, "logo");
  await db.update(brands).set({ logoKey }).where(eq(brands.id, brandId));
  return { logoUrl: await imageUrl(logoKey), dnaScore: await refreshDnaScore(db, brandId) };
}

/**
 * Quita el logo de la marca (el archivo queda para la purga de subidas).
 * @param brandId Marca ya autorizada.
 * @returns Score nuevo.
 */
export async function removeLogo(brandId: string): Promise<number> {
  await db.update(brands).set({ logoKey: null }).where(eq(brands.id, brandId));
  return refreshDnaScore(db, brandId);
}

/**
 * Avanza el paso del onboarding.
 * @param brandId Marca ya autorizada.
 * @param step Paso nuevo o `done`.
 */
export async function setOnboardingStep(brandId: string, step: string): Promise<void> {
  await db.update(brands).set({ onboardingStep: step }).where(eq(brands.id, brandId));
}
