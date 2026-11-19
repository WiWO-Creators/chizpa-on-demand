import { z } from "zod";

/** Redes donde se publica vía Zernio. */
export const SOCIAL_PLATFORMS = ["instagram", "facebook", "tiktok", "linkedin", "x", "youtube", "threads", "pinterest"] as const;
export type SocialPlatform = (typeof SOCIAL_PLATFORMS)[number];

/**
 * Redes que, tras el OAuth, publican en un destino elegido: la página de
 * Facebook, la organización de LinkedIn (o el perfil personal) o el tablero
 * de Pinterest.
 */
export const SOCIAL_DESTINATION_KINDS = {
  facebook: "facebook-page",
  linkedin: "linkedin-organization",
  pinterest: "pinterest-board",
} as const satisfies Partial<Record<SocialPlatform, string>>;
export type SocialDestinationKind = (typeof SOCIAL_DESTINATION_KINDS)[keyof typeof SOCIAL_DESTINATION_KINDS];

/**
 * Tipo de destino de una red, o `null` si publica en la propia cuenta.
 * @param platform Red.
 */
export function destinationKindOf(platform: string): SocialDestinationKind | null {
  return (SOCIAL_DESTINATION_KINDS as Record<string, SocialDestinationKind>)[platform] ?? null;
}

/** Destino de publicación de una cuenta (`detail`: usuario, categoría o descripción). */
export interface SocialDestination {
  id: string;
  name: string;
  detail: string | null;
}

/** Elección de destino; `null` vuelve al perfil personal (solo LinkedIn). */
export const selectDestinationSchema = z.object({ destinationId: z.string().trim().min(1).max(200).nullable() });

export const SOCIAL_POST_TYPES = ["feed", "reel", "story", "carousel"] as const;
export type SocialPostType = (typeof SOCIAL_POST_TYPES)[number];

export const SOCIAL_POST_STATUSES = ["draft", "needs_review", "scheduled", "publishing", "published", "failed", "partial"] as const;
export type SocialPostStatusValue = (typeof SOCIAL_POST_STATUSES)[number];

/** Estados en los que el post todavía se puede editar. */
export const EDITABLE_POST_STATUSES: readonly SocialPostStatusValue[] = ["draft", "needs_review", "failed"];

/** Largo máximo del caption (límite de Instagram). */
export const CAPTION_MAX_CHARS = 2_200;
/** Imágenes o videos por post. */
export const MAX_POST_ASSETS = 10;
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
  platform: z.enum(SOCIAL_PLATFORMS),
  postType: z.enum(SOCIAL_POST_TYPES).default("feed"),
  caption: z.string().trim().max(CAPTION_MAX_CHARS).default(""),
  scheduledAt: z.iso.datetime({ offset: true }),
  assetIds: z.array(z.uuid()).min(1).max(MAX_POST_ASSETS),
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

/** Tipo de media de un post: una imagen, un video o varias piezas (carrusel). */
export type PublishMediaKind = "image" | "video" | "carousel";

/** Tipos de asset que se pueden publicar en redes. */
export const PUBLISHABLE_ASSET_TYPES = ["image", "video", "carousel"] as const;

/** Tipos de asset que pueden ser una slide de un carrusel armado desde la Library. */
export const CAROUSEL_SLIDE_TYPES = ["image", "video"] as const;

/** Formatos que acepta cada red según la media. */
const POST_TYPES_BY_PLATFORM: Record<SocialPlatform, Record<PublishMediaKind, readonly SocialPostType[]>> = {
  instagram: { image: ["feed", "story"], video: ["reel", "story"], carousel: ["carousel"] },
  facebook: { image: ["feed", "story"], video: ["feed", "reel", "story"], carousel: ["carousel"] },
  tiktok: { image: [], video: ["feed"], carousel: ["carousel"] },
  linkedin: { image: ["feed"], video: ["feed"], carousel: ["carousel"] },
  x: { image: ["feed"], video: ["feed"], carousel: ["carousel"] },
  youtube: { image: [], video: ["feed", "reel"], carousel: [] },
  threads: { image: ["feed"], video: ["feed"], carousel: ["carousel"] },
  pinterest: { image: ["feed"], video: ["feed"], carousel: [] },
};

/**
 * Formatos de post que una red acepta para cierta media.
 * @param platform Red.
 * @param kind Media del post.
 * @returns Formatos posibles, vacío si la red no la admite.
 */
export function postTypesFor(platform: SocialPlatform, kind: PublishMediaKind): readonly SocialPostType[] {
  return POST_TYPES_BY_PLATFORM[platform][kind];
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
    .array(z.enum(SOCIAL_PLATFORMS))
    .min(1)
    .max(SOCIAL_PLATFORMS.length)
    .refine((list) => new Set(list).size === list.length, { message: "Redes repetidas" }),
  postType: z.enum(SOCIAL_POST_TYPES),
  assetIds: z
    .array(z.uuid())
    .min(1)
    .max(MAX_POST_ASSETS)
    .refine((list) => new Set(list).size === list.length, { message: "Assets repetidos" }),
  caption: z.string().trim().max(CAPTION_MAX_CHARS).default(""),
});
export type PublishFromLibraryInput = z.infer<typeof publishFromLibrarySchema>;
