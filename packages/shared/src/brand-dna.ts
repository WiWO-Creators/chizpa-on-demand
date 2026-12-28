/**
 * Brand DNA: validación de escrituras y cálculo del Brand DNA Score. El score
 * se calcula solo aquí (servidor y worker) y se guarda en `brands.dna_score`.
 */
import { z } from "zod";
import { pillars } from "./brands";

/** Pasos del onboarding de marca (segmento de la ruta `/onboarding/[brandId]/[step]`). */
export const ONBOARDING_STEPS = [
  "website-url",
  "analyzing",
  "manual-brand-profile",
  "select-pillars",
  "brand-dna-review",
  "invite-team",
] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];
/** Paso guardado cuando el onboarding terminó. */
export const ONBOARDING_DONE = "done";

export const pillarsSchema = z.object({ pillars: z.array(z.enum(pillars)).max(pillars.length) });
export const onboardingStepSchema = z.object({ step: z.enum([...ONBOARDING_STEPS, ONBOARDING_DONE]) });

const text = (max: number) => z.string().trim().max(max).nullable();
const list = z.array(z.string().trim().min(1).max(300)).max(30);

export const brandDnaSchema = z
  .object({
    toneOfVoice: text(2000),
    slogan: text(200),
    mission: text(1000),
    values: list,
    useEmojis: z.boolean(),
    copyExamplesGood: list,
    copyExamplesBad: list,
    extraGuidelines: text(4000),
    whatYouSell: text(2000),
    features: list,
    pricingModel: text(200),
    subindustry: text(120),
    niches: list,
    keywords: list,
    keywordsToAvoid: list,
    idealCustomer: text(2000),
    targetAudience: text(2000),
    painPoints: list,
    motivators: list,
    uniqueSellingPoints: list,
    valuePropositions: list,
    differentiator: text(2000),
    competitivePositioning: text(2000),
    competitiveInsights: text(4000),
    emergingTrends: list,
  })
  .partial();
export type BrandDnaInput = z.infer<typeof brandDnaSchema>;

export const MAX_BRAND_COLORS = 8;
export const hexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Color hexadecimal inválido");

export const brandColorsSchema = z.object({
  colors: z
    .array(z.object({ hex: hexColorSchema, usage: z.string().trim().max(60).nullable().optional() }))
    .max(MAX_BRAND_COLORS),
});
export type BrandColorsInput = z.infer<typeof brandColorsSchema>;

const fontName = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[\p{L}\p{N} ]+$/u, "Nombre de fuente inválido")
  .nullable();
export const brandFontsSchema = z.object({ heading: fontName, body: fontName }).partial();
export type BrandFontsInput = z.infer<typeof brandFontsSchema>;

/** Datos que determinan el score (los produce `@chizpa/brand`). */
export interface DnaScoreInput {
  description: string | null;
  websiteUrl: string | null;
  logoKey: string | null;
  colorCount: number;
  fontCount: number;
  productCount: number;
  /** Algún producto con calidad perfecta (ver `productQuality`). */
  hasPerfectProduct: boolean;
  toneOfVoice: string | null;
  targetAudience: string | null;
  idealCustomer: string | null;
  whatYouSell: string | null;
  uniqueSellingPoints: string[];
  painPoints: string[];
  keywords: string[];
}

/**
 * Peso de cada señal; suman 100. Identidad, visual y voz valen 15 cada una y
 * productos 11 (6 por tener uno y 5 por llevar uno a calidad perfecta), de
 * modo que una web analizada y confirmada supera el 50 %.
 */
export const DNA_SCORE_WEIGHTS = {
  description: 10,
  websiteUrl: 5,
  logo: 5,
  colors: 5,
  fonts: 5,
  toneOfVoice: 8,
  audience: 7,
  products: 6,
  perfectProduct: 5,
  whatYouSell: 12,
  uniqueSellingPoints: 12,
  painPoints: 10,
  keywords: 10,
} as const;
export type DnaSignal = keyof typeof DNA_SCORE_WEIGHTS;

/** Secciones del Brand DNA en orden de revisión y las señales que agrupan. */
export const DNA_SECTIONS = {
  identity: ["description", "websiteUrl"],
  visual: ["logo", "colors", "fonts"],
  voice: ["toneOfVoice", "audience"],
  products: ["products", "perfectProduct"],
  strategy: ["whatYouSell", "uniqueSellingPoints", "painPoints", "keywords"],
} as const satisfies Record<string, readonly DnaSignal[]>;
export type DnaSection = keyof typeof DNA_SECTIONS;
export const DNA_SECTION_ORDER = Object.keys(DNA_SECTIONS) as DnaSection[];

const filled = (value: string | null | undefined) => Boolean(value?.trim());

/**
 * Qué señales están completas.
 * @param input Señales de la marca.
 */
export function dnaSignals(input: DnaScoreInput): Record<DnaSignal, boolean> {
  return {
    description: filled(input.description),
    websiteUrl: filled(input.websiteUrl),
    logo: filled(input.logoKey),
    colors: input.colorCount > 0,
    fonts: input.fontCount > 0,
    toneOfVoice: filled(input.toneOfVoice),
    audience: filled(input.targetAudience) || filled(input.idealCustomer),
    products: input.productCount > 0,
    perfectProduct: input.hasPerfectProduct,
    whatYouSell: filled(input.whatYouSell),
    uniqueSellingPoints: input.uniqueSellingPoints.length > 0,
    painPoints: input.painPoints.length > 0,
    keywords: input.keywords.length > 0,
  };
}

/**
 * Brand DNA Score de 0 a 100 según los campos completos.
 * @param input Señales de la marca.
 */
export function computeDnaScore(input: DnaScoreInput): number {
  const signals = dnaSignals(input);
  return (Object.keys(signals) as DnaSignal[]).reduce(
    (score, key) => (signals[key] ? score + DNA_SCORE_WEIGHTS[key] : score),
    0,
  );
}

/**
 * Puntos que aún faltan en una sección (para «Completa X → llega a Y %»).
 * @param signals Resultado de `dnaSignals`.
 * @param section Sección.
 */
export function sectionGap(signals: Record<DnaSignal, boolean>, section: DnaSection): number {
  return DNA_SECTIONS[section].reduce((gap, key) => (signals[key] ? gap : gap + DNA_SCORE_WEIGHTS[key]), 0);
}

/** Tipos de imagen aceptados para logo e imágenes de producto. */
export const BRAND_IMAGE_TYPES = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/svg+xml": "svg",
} as const;
export type BrandImageMime = keyof typeof BRAND_IMAGE_TYPES;
export const BRAND_IMAGE_PURPOSES = ["logo", "product"] as const;
export type BrandImagePurpose = (typeof BRAND_IMAGE_PURPOSES)[number];
/** Tamaño máximo por propósito (Holo: logo 5 MB, producto 7 MB). */
export const BRAND_IMAGE_MAX_BYTES: Record<BrandImagePurpose, number> = {
  logo: 5 * 1024 * 1024,
  product: 7 * 1024 * 1024,
};
/** Lado mayor mínimo de un logo raster. */
export const LOGO_MIN_EDGE_PX = 256;
/** El SVG solo se acepta como logo. */
const SVG_PURPOSES: readonly BrandImagePurpose[] = ["logo"];

/**
 * Motivo por el que una imagen de marca no se puede subir, o `null`.
 * @param purpose Logo o producto.
 * @param mime Tipo informado.
 * @param size Bytes.
 */
export function brandImageRejection(purpose: BrandImagePurpose, mime: string, size: number): "type" | "size" | null {
  if (!(mime in BRAND_IMAGE_TYPES)) return "type";
  if (mime === "image/svg+xml" && !SVG_PURPOSES.includes(purpose)) return "type";
  return size > BRAND_IMAGE_MAX_BYTES[purpose] ? "size" : null;
}

export const brandImageUploadSchema = z
  .object({
    purpose: z.enum(BRAND_IMAGE_PURPOSES),
    fileName: z.string().trim().min(1).max(200),
    mime: z.enum(Object.keys(BRAND_IMAGE_TYPES) as [BrandImageMime, ...BrandImageMime[]]),
    size: z.number().int().positive(),
  })
  .refine((value) => brandImageRejection(value.purpose, value.mime, value.size) === null, {
    message: "La imagen no cumple el tipo o tamaño permitido.",
    path: ["size"],
  });
export type BrandImageUpload = z.infer<typeof brandImageUploadSchema>;

export const brandLogoSchema = z.object({ uploadId: z.uuid() });

/** Límite de imágenes por producto (Holo: 20). */
export const MAX_PRODUCT_IMAGES = 20;
/** Imágenes desde las que un producto tiene calidad perfecta (Holo: 5). */
export const PERFECT_PRODUCT_IMAGES = 5;
export const PRODUCT_QUALITIES = ["bad", "good", "perfect"] as const;
export type ProductQuality = (typeof PRODUCT_QUALITIES)[number];

/**
 * Calidad de un producto: sin nombre o sin imágenes es «bad»; con menos de
 * `PERFECT_PRODUCT_IMAGES` imágenes, «good»; desde ahí, «perfect».
 * @param product Nombre y cantidad de imágenes.
 */
export function productQuality(product: { title: string; imageCount: number }): ProductQuality {
  if (!filled(product.title) || product.imageCount <= 0) return "bad";
  return product.imageCount < PERFECT_PRODUCT_IMAGES ? "good" : "perfect";
}

/**
 * Imágenes que faltan para la calidad perfecta (0 si ya la tiene).
 * @param imageCount Imágenes actuales.
 */
export function missingProductImages(imageCount: number): number {
  return Math.max(PERFECT_PRODUCT_IMAGES - imageCount, 0);
}
const optionalUrl = z
  .string()
  .trim()
  .max(2048)
  .pipe(z.url({ protocol: /^https?$/ }))
  .nullable();

/** Alta o edición de producto; las imágenes son subidas confirmadas o claves ya guardadas. */
export const productSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(4000).nullable().optional(),
  price: z.number().nonnegative().max(1e9).nullable().optional(),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/, "Moneda ISO 4217")
    .nullable()
    .optional(),
  url: optionalUrl.optional(),
  images: z.array(z.string().min(1).max(1024)).min(1).max(MAX_PRODUCT_IMAGES),
});
export type ProductInput = z.infer<typeof productSchema>;
export const productUpdateSchema = productSchema.partial();

export const productImportSchema = z.object({ url: z.string().trim().max(2048).pipe(z.url({ protocol: /^https?$/ })) });

/** Máximo de competidores por marca. */
export const MAX_COMPETITORS = 20;

/** Búsqueda de anunciantes en la biblioteca de anuncios. */
export const advertiserSearchSchema = z.object({ q: z.string().trim().min(2).max(80) });

/** Anunciante elegido en la búsqueda para seguir sus anuncios. */
export const advertiserSchema = z.object({
  pageId: z.string().regex(/^\d{1,30}$/, "Página inválida"),
  name: z.string().trim().min(1).max(120),
  category: z.string().trim().max(120).nullable(),
  pageUrl: z.url({ protocol: /^https$/ }).max(500).nullable(),
  imageUrl: z.url({ protocol: /^https$/ }).max(2000).nullable(),
  instagramUsername: z.string().trim().max(60).nullable(),
  instagramFollowers: z.number().int().nonnegative().nullable(),
  facebookFollowers: z.number().int().nonnegative().nullable(),
});
export type AdvertiserInput = z.infer<typeof advertiserSchema>;

export const saveAdvertisersSchema = z.object({
  advertisers: z.array(advertiserSchema).min(1).max(MAX_COMPETITORS),
});

/* ---------- Memoria de marca ---------- */

/** Ámbitos de una memoria: a qué tipo de contenido aplica. */
export const MEMORY_SCOPES = ["general", "image", "video", "email", "newsletter", "social", "ads", "seo"] as const;
export type MemoryScope = (typeof MEMORY_SCOPES)[number];
export const MEMORY_MAX_CHARS = 1_000;
/** Tope de memorias por marca, para que el prompt no crezca sin límite. */
export const MEMORY_MAX_PER_BRAND = 200;

export const memoryInputSchema = z.object({
  memory: z.string().trim().min(1).max(MEMORY_MAX_CHARS),
  scope: z.enum(MEMORY_SCOPES).default("general"),
});
export type MemoryInput = z.infer<typeof memoryInputSchema>;

export const memorySearchSchema = z.object({
  query: z.string().trim().min(1).max(200).optional(),
  scope: z.enum(MEMORY_SCOPES).optional(),
  limit: z.number().int().min(1).max(10).default(5),
});
export type MemorySearch = z.infer<typeof memorySearchSchema>;

/** Memoria tal como la ven la UI y el agente. */
export interface MemoryView {
  id: string;
  scope: MemoryScope;
  memory: string;
  createdAt: string;
  updatedAt: string;
}
