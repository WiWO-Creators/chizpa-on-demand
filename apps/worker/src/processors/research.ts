/**
 * Research de marca: rastrea la web, extrae el Brand DNA con IA, copia logo e
 * imágenes de productos al bucket y guarda todo sin pisar lo que el usuario ya
 * editó. Al terminar recalcula el score y avanza el onboarding.
 */
import { extractBrandDna, type ResearchedDna } from "@chizpa/ai";
import { refreshDnaScore } from "@chizpa/brand";
import { importFirstImage, importRemoteImage } from "@chizpa/brand/images";
import { schema, type Database } from "@chizpa/db";
import type { ResearchJob } from "@chizpa/jobs";
import { researchSite, ScrapeError, type SiteResearch } from "@chizpa/scrape";
import { defaultBrandName, MAX_BRAND_COLORS } from "@chizpa/shared";
import { UnrecoverableError } from "bullmq";
import { eq } from "drizzle-orm";
import type { WorkerDeps } from "../deps";

const { brands, brandDna, brandColors, brandFonts, brandProducts, brandCompetitors } = schema;
type BrandRow = typeof brands.$inferSelect;
type DnaRow = typeof brandDna.$inferSelect;
type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

const PERMANENT_REASONS = new Set<ScrapeError["reason"]>(["blocked", "robots", "type", "size"]);

/**
 * Paso al que se avanza tras un research exitoso si el usuario ya eligió
 * pilares y está esperando en `analyzing`.
 */
const NEXT_ONBOARDING_STEP = "brand-dna-review";
/** Campos del Brand DNA que el research puede completar. */
const DNA_TEXT_FIELDS = ["toneOfVoice", "slogan", "mission", "whatYouSell", "pricingModel", "subindustry", "idealCustomer", "targetAudience", "differentiator"] as const;
const DNA_LIST_FIELDS = ["values", "features", "niches", "keywords", "painPoints", "motivators", "uniqueSellingPoints", "valuePropositions"] as const;

/**
 * Solo los campos vacíos del DNA actual, para no pisar ediciones del usuario.
 * @param current DNA guardado.
 * @param found DNA extraído.
 */
export function dnaPatch(current: DnaRow, found: ResearchedDna): Partial<DnaRow> {
  const patch: Partial<DnaRow> = {};
  for (const field of DNA_TEXT_FIELDS) {
    const value = found[field]?.trim();
    if (!current[field]?.trim() && value) patch[field] = value;
  }
  for (const field of DNA_LIST_FIELDS) {
    if (current[field].length === 0 && found[field].length > 0) patch[field] = found[field].map((item) => item.trim()).filter(Boolean);
  }
  return patch;
}

/**
 * Guarda colores y fuentes si la marca aún no tiene.
 * @param tx Transacción.
 * @param brandId Marca.
 * @param site Señales del sitio.
 */
async function saveVisualIdentity(tx: Tx, brandId: string, site: SiteResearch): Promise<void> {
  const hasColors = (await tx.$count(brandColors, eq(brandColors.brandId, brandId))) > 0;
  if (!hasColors && site.colors.length > 0) {
    await tx.insert(brandColors).values(site.colors.slice(0, MAX_BRAND_COLORS).map((hex, position) => ({ brandId, hex, position })));
  }
  const hasFonts = (await tx.$count(brandFonts, eq(brandFonts.brandId, brandId))) > 0;
  const [heading, body = heading] = site.fonts;
  if (!hasFonts && heading) {
    await tx.insert(brandFonts).values([
      { brandId, role: "heading", googleFontName: heading },
      { brandId, role: "body", googleFontName: body },
    ]);
  }
}

/**
 * Agrega competidores sugeridos que no estén ya (por dominio o nombre).
 * @param tx Transacción.
 * @param brandId Marca.
 * @param found Sugerencias de la IA.
 */
async function saveCompetitors(tx: Tx, brandId: string, found: ResearchedDna["competitors"]): Promise<void> {
  const existing = await tx.select({ name: brandCompetitors.name, domain: brandCompetitors.domain }).from(brandCompetitors).where(eq(brandCompetitors.brandId, brandId));
  const known = new Set(existing.flatMap((row) => [row.name.toLowerCase(), row.domain?.toLowerCase()].filter(Boolean)));
  const fresh = found.filter((item) => !known.has(item.name.toLowerCase()) && !(item.domain && known.has(item.domain.toLowerCase())));
  if (fresh.length === 0) return;
  await tx.insert(brandCompetitors).values(
    fresh.map((item) => ({
      brandId,
      name: item.name,
      domain: item.domain && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(item.domain) ? item.domain.toLowerCase() : null,
      description: item.description,
      isUserAdded: false,
    })),
  );
}

/**
 * Productos encontrados con su imagen copiada al bucket (si existe).
 * @param deps Dependencias.
 * @param brand Marca.
 * @param site Señales del sitio.
 */
async function importProducts(deps: WorkerDeps, brand: BrandRow, site: SiteResearch) {
  const target = { brandId: brand.id, teamId: brand.teamId, userId: null, purpose: "product" as const };
  return Promise.all(
    site.products.map(async (product) => {
      const image = product.imageUrl ? await importRemoteImage(deps, target, product.imageUrl) : null;
      return {
        brandId: brand.id,
        title: product.title,
        description: product.description,
        price: product.price === null ? null : String(product.price),
        currency: product.currency,
        url: product.url,
        images: image ? [image.key] : [],
      };
    }),
  );
}

/**
 * Ejecuta el research de una marca.
 * @param deps Dependencias (incluye el fetcher seguro).
 * @param job Marca y URL.
 * @param signal Cancelación del job.
 */
export async function processResearch(deps: WorkerDeps, job: ResearchJob, signal?: AbortSignal): Promise<void> {
  const [brand] = await deps.db.select().from(brands).where(eq(brands.id, job.brandId)).limit(1);
  if (!brand || brand.deletedAt) return;

  const site = await researchSite(deps.fetcher, job.url, signal).catch((error: unknown) => {
    // Sitios bloqueados o que prohíben el rastreo no mejoran reintentando.
    if (error instanceof ScrapeError && PERMANENT_REASONS.has(error.reason)) {
      throw Object.assign(new UnrecoverableError(error.message), { reason: error.reason });
    }
    throw error;
  });
  const found = await extractBrandDna(
    deps.ai,
    { brandName: brand.name, url: job.url, language: brand.contentLanguage, pages: site.pages },
    signal,
  );
  const logo = brand.logoKey
    ? null
    : await importFirstImage(deps, { brandId: brand.id, teamId: brand.teamId, userId: null, purpose: "logo" }, site.logoCandidates);
  const hasProducts = (await deps.db.$count(brandProducts, eq(brandProducts.brandId, brand.id))) > 0;
  const products = hasProducts ? [] : await importProducts(deps, brand, site);

  await deps.db.transaction(async (tx) => {
    await tx.insert(brandDna).values({ brandId: brand.id }).onConflictDoNothing();
    const [current] = await tx.select().from(brandDna).where(eq(brandDna.brandId, brand.id)).for("update");
    const patch = dnaPatch(current!, found);
    if (Object.keys(patch).length > 0) await tx.update(brandDna).set(patch).where(eq(brandDna.brandId, brand.id));
    await saveVisualIdentity(tx, brand.id, site);
    await saveCompetitors(tx, brand.id, found.competitors);
    if (products.length > 0) await tx.insert(brandProducts).values(products);
    await tx
      .update(brands)
      .set({
        name: brand.name === defaultBrandName(job.url) && found.name.trim() ? found.name.trim().slice(0, 80) : brand.name,
        description: brand.description?.trim() ? brand.description : found.description,
        logoKey: brand.logoKey ?? logo?.key ?? null,
        researchStatus: "done",
        researchError: null,
        researchCompletedAt: new Date(),
        onboardingStep: brand.onboardingStep === "analyzing" ? NEXT_ONBOARDING_STEP : brand.onboardingStep,
      })
      .where(eq(brands.id, brand.id));
  });
  await refreshDnaScore(deps.db, brand.id);
}

/**
 * Código de error legible por la UI para un research fallido.
 * @param error Error final.
 */
export function researchErrorCode(error: unknown): string {
  if (error instanceof ScrapeError) return error.reason;
  const reason = (error as { reason?: unknown } | null)?.reason;
  return typeof reason === "string" ? reason : "internal";
}

/**
 * Marca el research como fallido (último intento).
 * @param deps Dependencias.
 * @param brandId Marca.
 * @param error Error final.
 */
export async function failResearch(deps: WorkerDeps, brandId: string, error: unknown): Promise<void> {
  await deps.db.update(brands).set({ researchStatus: "failed", researchError: researchErrorCode(error) }).where(eq(brands.id, brandId));
}
