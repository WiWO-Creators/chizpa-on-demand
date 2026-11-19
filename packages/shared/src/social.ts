import { z } from "zod";

/** Redes donde se publica vía Zernio. */
export const SOCIAL_PLATFORMS = ["instagram", "facebook", "tiktok", "linkedin", "x", "youtube", "threads", "pinterest"] as const;
export type SocialPlatform = (typeof SOCIAL_PLATFORMS)[number];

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
