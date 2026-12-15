import { z } from "zod";

/**
 * Id de una red en Chizpa. Es abierto a propósito: cualquier red que Zernio
 * soporte puede conectarse y publicar; las que no figuran en
 * `SOCIAL_PLATFORM_REGISTRY` usan límites seguros por defecto.
 */
export type SocialPlatform = string;

export const SOCIAL_POST_TYPES = ["feed", "reel", "story", "carousel"] as const;
export type SocialPostType = (typeof SOCIAL_POST_TYPES)[number];

/** Tipo de media de un post: una imagen, un video o varias piezas (carrusel). */
export type PublishMediaKind = "image" | "video" | "carousel";

/** Cómo cuenta cada red el largo del caption. */
export type CaptionMeasure = "characters" | "graphemes" | "x_weighted" | "utf8_bytes";

/**
 * Redes que, tras el OAuth, publican en un destino elegido: la página de
 * Facebook, la organización de LinkedIn (o el perfil personal) o el tablero
 * de Pinterest.
 */
export const SOCIAL_DESTINATION_KINDS = {
  facebook: "facebook-page",
  linkedin: "linkedin-organization",
  pinterest: "pinterest-board",
} as const;
export type SocialDestinationKind = (typeof SOCIAL_DESTINATION_KINDS)[keyof typeof SOCIAL_DESTINATION_KINDS];

/**
 * Tipo de destino de una red, o `null` si publica en la propia cuenta.
 * @param platform Red.
 */
export function destinationKindOf(platform: string): SocialDestinationKind | null {
  return (SOCIAL_DESTINATION_KINDS as Record<string, SocialDestinationKind>)[platform] ?? null;
}

/** Ficha de una red: nombre, límites y formatos que acepta. */
export interface SocialPlatformSpec {
  /** Id en Chizpa (se guarda en la base). */
  id: string;
  /** Valor `platform` de Zernio cuando difiere del id propio. */
  providerId?: string;
  label: string;
  /** Largo máximo del caption, medido con `measure`. */
  captionLimit: number;
  /** Piezas de media por post. */
  maxMedia: number;
  /** La red acepta posts solo de texto, sin media. */
  textOnly?: boolean;
  measure: CaptionMeasure;
  /** Formatos de post aceptados según la media (vacío: no la admite). */
  postTypes: Record<PublishMediaKind, readonly SocialPostType[]>;
}

/**
 * Redes conocidas, con la conexión OAuth hospedada de Zernio. Para sumar una
 * red basta una entrada nueva (límites en la doc de Zernio, `/platforms/<red>`).
 * Quedan fuera las que no conectan por OAuth (Telegram, Discord, Slack) o
 * no publican hoy (Reddit, Snapchat).
 */
export const SOCIAL_PLATFORM_REGISTRY: readonly SocialPlatformSpec[] = [
  {
    id: "instagram",
    label: "Instagram",
    captionLimit: 2_200,
    maxMedia: 10,
    measure: "characters",
    postTypes: { image: ["feed", "story"], video: ["reel", "story"], carousel: ["carousel"] },
  },
  {
    id: "facebook",
    label: "Facebook",
    captionLimit: 63_206,
    maxMedia: 10,
    textOnly: true,
    measure: "characters",
    postTypes: { image: ["feed", "story"], video: ["feed", "reel", "story"], carousel: ["carousel"] },
  },
  {
    id: "tiktok",
    label: "TikTok",
    captionLimit: 2_200,
    maxMedia: 35,
    measure: "characters",
    postTypes: { image: [], video: ["feed"], carousel: ["carousel"] },
  },
  {
    id: "linkedin",
    label: "LinkedIn",
    captionLimit: 3_000,
    maxMedia: 20,
    textOnly: true,
    measure: "characters",
    postTypes: { image: ["feed"], video: ["feed"], carousel: ["carousel"] },
  },
  {
    id: "x",
    providerId: "twitter",
    label: "X",
    captionLimit: 280,
    maxMedia: 4,
    textOnly: true,
    measure: "x_weighted",
    postTypes: { image: ["feed"], video: ["feed"], carousel: ["carousel"] },
  },
  {
    id: "youtube",
    label: "YouTube",
    captionLimit: 5_000,
    maxMedia: 1,
    measure: "utf8_bytes",
    postTypes: { image: [], video: ["feed", "reel"], carousel: [] },
  },
  {
    id: "threads",
    label: "Threads",
    captionLimit: 500,
    maxMedia: 20,
    textOnly: true,
    measure: "characters",
    postTypes: { image: ["feed"], video: ["feed"], carousel: ["carousel"] },
  },
  {
    id: "pinterest",
    label: "Pinterest",
    captionLimit: 500,
    maxMedia: 5,
    measure: "characters",
    postTypes: { image: ["feed"], video: ["feed"], carousel: [] },
  },
  {
    id: "bluesky",
    label: "Bluesky",
    captionLimit: 300,
    maxMedia: 4,
    textOnly: true,
    measure: "graphemes",
    postTypes: { image: ["feed"], video: ["feed"], carousel: ["carousel"] },
  },
  {
    id: "googlebusiness",
    label: "Google Business",
    captionLimit: 1_500,
    maxMedia: 1,
    measure: "characters",
    postTypes: { image: ["feed"], video: [], carousel: [] },
  },
];

/** Ids de las redes conocidas, en el orden en que se muestran. */
export const SOCIAL_PLATFORMS: readonly SocialPlatform[] = SOCIAL_PLATFORM_REGISTRY.map((spec) => spec.id);

/**
 * Redes a mostrar: las conocidas y, al final, las conectadas que no figuran en el registro.
 * @param connected Redes con cuenta conectada.
 */
export function platformsToShow(connected: Iterable<SocialPlatform>): SocialPlatform[] {
  const extra = [...new Set(connected)].filter((platform) => !SOCIAL_PLATFORMS.includes(platform));
  return [...SOCIAL_PLATFORMS, ...extra];
}

/** Máximo de redes distintas en un mismo publicado. */
export const MAX_PLATFORMS_PER_PUBLISH = 24;

/** Límites de una red desconocida: conservadores para no fallar en el proveedor. */
const DEFAULT_PLATFORM_LIMITS = {
  captionLimit: 280,
  maxMedia: 1,
  measure: "characters",
  postTypes: { image: ["feed"], video: ["feed"], carousel: [] },
} as const satisfies Omit<SocialPlatformSpec, "id" | "label">;

const REGISTRY_BY_ID = new Map(SOCIAL_PLATFORM_REGISTRY.map((spec) => [spec.id, spec]));
const REGISTRY_BY_PROVIDER_ID = new Map(SOCIAL_PLATFORM_REGISTRY.map((spec) => [spec.providerId ?? spec.id, spec]));

/** Proveedores de `integration_accounts` que no son redes sociales. */
export const NON_SOCIAL_PROVIDERS = ["meta_ads", "wordpress", "shopify", "webhook", "custom"] as const;

/** Forma válida de un id de red: minúsculas y dígitos, sin separadores. */
const PLATFORM_ID_PATTERN = /^[a-z][a-z0-9]{1,31}$/;

/**
 * Indica si un valor puede ser el id de una red social: una conocida o
 * cualquier id con forma válida (las de Ads y los proveedores no sociales
 * quedan fuera).
 * @param value Valor a revisar.
 */
export function isSocialPlatform(value: unknown): value is SocialPlatform {
  if (typeof value !== "string") return false;
  if (REGISTRY_BY_ID.has(value)) return true;
  return PLATFORM_ID_PATTERN.test(value) && !value.endsWith("ads") && !(NON_SOCIAL_PROVIDERS as readonly string[]).includes(value);
}

/** Id de red válido (conocida o no) para entradas de API. */
export const socialPlatformSchema = z.string().refine(isSocialPlatform, { message: "Red no soportada." });

/**
 * Ficha de una red; para una desconocida, nombre capitalizado y límites seguros.
 * @param platform Id de la red.
 */
export function platformSpec(platform: SocialPlatform): SocialPlatformSpec {
  return REGISTRY_BY_ID.get(platform) ?? { ...DEFAULT_PLATFORM_LIMITS, id: platform, label: platform.charAt(0).toUpperCase() + platform.slice(1) };
}

/**
 * Nombre para mostrar de una red.
 * @param platform Id de la red.
 */
export function platformLabel(platform: SocialPlatform): string {
  return platformSpec(platform).label;
}

/**
 * Valor `platform` que entiende Zernio para un id propio.
 * @param platform Id en Chizpa.
 */
export function toProviderPlatform(platform: SocialPlatform): string {
  return REGISTRY_BY_ID.get(platform)?.providerId ?? platform;
}

/**
 * Id propio de una red a partir del valor `platform` de Zernio.
 * @param providerPlatform Valor de Zernio.
 */
export function fromProviderPlatform(providerPlatform: string): SocialPlatform {
  return REGISTRY_BY_PROVIDER_ID.get(providerPlatform)?.id ?? providerPlatform;
}

/** Destino de publicación de una cuenta (`detail`: usuario, categoría o descripción). */
export interface SocialDestination {
  id: string;
  name: string;
  detail: string | null;
}

/** Elección de destino; `null` vuelve al perfil personal (solo LinkedIn). */
export const selectDestinationSchema = z.object({ destinationId: z.string().trim().min(1).max(200).nullable() });

export const SOCIAL_POST_STATUSES = ["draft", "needs_review", "scheduled", "publishing", "published", "failed", "partial"] as const;
export type SocialPostStatusValue = (typeof SOCIAL_POST_STATUSES)[number];

/** Estados en los que el post todavía se puede editar. */
export const EDITABLE_POST_STATUSES: readonly SocialPostStatusValue[] = ["draft", "needs_review", "failed"];

/** Tope absoluto del caption (el de Facebook); cada red tiene el suyo en su ficha del registro. */
export const CAPTION_MAX_CHARS = 63_206;
/** Imágenes o videos por post. */
export const MAX_POST_ASSETS = 10;

/**
 * Límites de una red: largo del caption, piezas por post y forma de contar.
 * @param platform Id de la red (las desconocidas usan límites seguros).
 */
export function platformLimits(platform: SocialPlatform): Pick<SocialPlatformSpec, "captionLimit" | "maxMedia" | "measure"> {
  const { captionLimit, maxMedia, measure } = platformSpec(platform);
  return { captionLimit, maxMedia, measure };
}

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** En X cada enlace cuenta como 23 caracteres, sin importar su largo. */
const X_URL_WEIGHT = 23;
const X_URL = /https?:\/\/\S+/g;

/**
 * Peso de un carácter en X: 1 para alfabetos latinos y puntuación común,
 * 2 para el resto (CJK, emoji).
 * @param codePoint Punto de código.
 */
function xCharWeight(codePoint: number): number {
  const light =
    codePoint <= 0x10ff ||
    (codePoint >= 0x2000 && codePoint <= 0x200d) ||
    (codePoint >= 0x2010 && codePoint <= 0x201f) ||
    (codePoint >= 0x2032 && codePoint <= 0x2037);
  return light ? 1 : 2;
}

/**
 * Largo del caption como lo cuenta la red.
 * @param text Caption.
 * @param platform Red.
 */
export function captionLength(text: string, platform: SocialPlatform): number {
  const { measure } = platformSpec(platform);
  if (measure === "utf8_bytes") return new TextEncoder().encode(text).length;
  if (measure === "characters") return [...text].length;
  if (measure === "graphemes") return [...graphemes.segment(text)].length;
  let urls = 0;
  const rest = text.replace(X_URL, () => {
    urls += 1;
    return "";
  });
  return urls * X_URL_WEIGHT + [...rest].reduce((sum, char) => sum + xCharWeight(char.codePointAt(0)!), 0);
}

/**
 * Primera red cuyo límite no cumple el post (caption o cantidad de piezas).
 * @param platforms Redes destino.
 * @param caption Caption.
 * @param mediaCount Piezas del post.
 * @returns La red y el motivo, o `null` si cabe en todas.
 */
export function platformLimitIssue(
  platforms: readonly SocialPlatform[],
  caption: string,
  mediaCount: number,
): { platform: SocialPlatform; reason: "caption" | "media" } | null {
  for (const platform of platforms) {
    const limits = platformSpec(platform);
    if (captionLength(caption, platform) > limits.captionLimit) return { platform, reason: "caption" };
    if (mediaCount > limits.maxMedia) return { platform, reason: "media" };
  }
  return null;
}

/** Mensaje de un límite incumplido, para errores de validación. */
const limitMessage = (issue: NonNullable<ReturnType<typeof platformLimitIssue>>) =>
  issue.reason === "caption"
    ? `El caption supera el límite de ${platformLabel(issue.platform)} (${platformSpec(issue.platform).captionLimit}).`
    : `${platformLabel(issue.platform)} admite hasta ${platformSpec(issue.platform).maxMedia} piezas por post.`;
/** Anticipación mínima para programar un post. */
export const MIN_SCHEDULE_LEAD_MS = 60_000;
/** Rango máximo que devuelve el calendario (6 semanas + margen). */
export const CALENDAR_MAX_RANGE_DAYS = 62;

const DAY_MS = 86_400_000;

/** Rango del calendario: `from` y `to` en ISO, con un máximo de días. */
export const calendarRangeSchema = z
  .object({ from: z.iso.datetime({ offset: true }), to: z.iso.datetime({ offset: true }) })
  .refine(({ from, to }) => Date.parse(to) > Date.parse(from), { message: "Rango inválido", path: ["to"] })
  .refine(({ from, to }) => Date.parse(to) - Date.parse(from) <= CALENDAR_MAX_RANGE_DAYS * DAY_MS, { message: "Rango demasiado largo", path: ["to"] });

/** Post creado por el agente o por el usuario. */
export const createSocialPostSchema = z.object({
  platform: socialPlatformSchema,
  postType: z.enum(SOCIAL_POST_TYPES).default("feed"),
  caption: z.string().trim().max(CAPTION_MAX_CHARS).default(""),
  scheduledAt: z.iso.datetime({ offset: true }),
  assetIds: z.array(z.uuid()).max(MAX_POST_ASSETS).default([]),
}).superRefine((value, ctx) => {
  if (value.assetIds.length === 0 && !platformSpec(value.platform).textOnly) {
    ctx.addIssue({ code: "custom", message: `${platformLabel(value.platform)} necesita al menos una imagen o video.`, path: ["assetIds"] });
    return;
  }
  if (value.assetIds.length === 0 && value.caption.length === 0) {
    ctx.addIssue({ code: "custom", message: "Un post sin media necesita texto.", path: ["caption"] });
    return;
  }
  const issue = platformLimitIssue([value.platform], value.caption, value.assetIds.length);
  if (issue) ctx.addIssue({ code: "custom", message: limitMessage(issue), path: [issue.reason === "caption" ? "caption" : "assetIds"] });
});
export type CreateSocialPostInput = z.infer<typeof createSocialPostSchema>;

/** Edición desde la revisión: caption y/o fecha. */
export const updateSocialPostSchema = z
  .object({
    caption: z.string().trim().max(CAPTION_MAX_CHARS).optional(),
    scheduledAt: z.iso.datetime({ offset: true }).optional(),
  })
  .refine((value) => value.caption !== undefined || value.scheduledAt !== undefined, { message: "Nada que actualizar" });
export type UpdateSocialPostInput = z.infer<typeof updateSocialPostSchema>;

/** Acciones de estado sobre un post. */
export const socialPostActionSchema = z.object({ action: z.enum(["approve", "cancel"]) });
export type SocialPostAction = z.infer<typeof socialPostActionSchema>["action"];

/**
 * Indica si una fecha sirve para programar (en el futuro con la anticipación mínima).
 * @param iso Fecha ISO.
 * @param now Momento de referencia.
 */
export function isSchedulable(iso: string | Date, now: Date = new Date()): boolean {
  const at = typeof iso === "string" ? Date.parse(iso) : iso.getTime();
  return Number.isFinite(at) && at - now.getTime() >= MIN_SCHEDULE_LEAD_MS;
}

/** Tipos de asset que se pueden publicar en redes. */
export const PUBLISHABLE_ASSET_TYPES = ["image", "video", "carousel"] as const;

/** Tipos de asset que pueden ser una slide de un carrusel armado desde la Library. */
export const CAROUSEL_SLIDE_TYPES = ["image", "video"] as const;

/**
 * Formatos de post que una red acepta para cierta media.
 * @param platform Red.
 * @param kind Media del post.
 * @returns Formatos posibles, vacío si la red no la admite.
 */
export function postTypesFor(platform: SocialPlatform, kind: PublishMediaKind): readonly SocialPostType[] {
  return platformSpec(platform).postTypes[kind];
}

/**
 * Formatos que aceptan todas las redes elegidas a la vez.
 * @param platforms Redes elegidas.
 * @param kind Media del post.
 */
export function commonPostTypes(platforms: readonly SocialPlatform[], kind: PublishMediaKind): SocialPostType[] {
  if (platforms.length === 0) return [];
  return SOCIAL_POST_TYPES.filter((type) => platforms.every((platform) => postTypesFor(platform, kind).includes(type)));
}

/**
 * Media de un post según los tipos de sus assets, en orden.
 * @param types Tipos de asset.
 * @returns La media, o `null` si la combinación no se puede publicar.
 */
export function mediaKindOf(types: readonly string[]): PublishMediaKind | null {
  if (types.length === 1) {
    const [only] = types;
    return (PUBLISHABLE_ASSET_TYPES as readonly string[]).includes(only!) ? (only as PublishMediaKind) : null;
  }
  if (types.length < 2 || types.length > MAX_POST_ASSETS) return null;
  return types.every((type) => (CAROUSEL_SLIDE_TYPES as readonly string[]).includes(type)) ? "carousel" : null;
}

/** Publicar desde la Library: un post en revisión por red con los mismos assets. */
export const publishFromLibrarySchema = z.object({
  platforms: z
    .array(socialPlatformSchema)
    .min(1)
    .max(MAX_PLATFORMS_PER_PUBLISH)
    .refine((list) => new Set(list).size === list.length, { message: "Redes repetidas" }),
  postType: z.enum(SOCIAL_POST_TYPES),
  assetIds: z
    .array(z.uuid())
    .min(1)
    .max(MAX_POST_ASSETS)
    .refine((list) => new Set(list).size === list.length, { message: "Assets repetidos" }),
  caption: z.string().trim().max(CAPTION_MAX_CHARS).default(""),
}).superRefine((value, ctx) => {
  const issue = platformLimitIssue(value.platforms, value.caption, value.assetIds.length);
  if (issue) ctx.addIssue({ code: "custom", message: limitMessage(issue), path: [issue.reason === "caption" ? "caption" : "assetIds"] });
});
export type PublishFromLibraryInput = z.infer<typeof publishFromLibrarySchema>;
