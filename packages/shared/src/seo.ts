import { z } from "zod";

/** Destinos donde se publican los artículos del blog. */
export const SEO_PROVIDERS = ["wordpress", "shopify", "webhook", "custom"] as const;
export type SeoProvider = (typeof SEO_PROVIDERS)[number];

export const SEO_ARTICLE_STATUSES = [
  "idea",
  "outline",
  "draft",
  "approved",
  "scheduled",
  "publishing",
  "published",
  "failed",
] as const;
export type SeoArticleStatus = (typeof SEO_ARTICLE_STATUSES)[number];

/** Estados en los que el artículo todavía se puede aprobar o editar. */
export const EDITABLE_ARTICLE_STATUSES: readonly SeoArticleStatus[] = ["idea", "outline", "draft", "approved", "failed"];

/** Largo mínimo del secreto HMAC de un webhook. */
export const WEBHOOK_SECRET_MIN_CHARS = 16;

const httpsUrl = z
  .url({ protocol: /^https$/ })
  .max(2_000)
  .transform((value) => value.replace(/\/+$/, ""));

/** Artículo del calendario SEO a partir de un blog de la Library. */
export const createSeoArticleSchema = z.object({
  blogAssetId: z.uuid(),
  scheduledAt: z.iso.datetime({ offset: true }),
  keyword: z.string().trim().max(120).optional(),
});
export type CreateSeoArticleInput = z.infer<typeof createSeoArticleSchema>;

/** Cambio de fecha de un artículo. */
export const updateSeoArticleSchema = z.object({ scheduledAt: z.iso.datetime({ offset: true }) });
export type UpdateSeoArticleInput = z.infer<typeof updateSeoArticleSchema>;

/** Acciones de estado sobre un artículo. */
export const seoArticleActionSchema = z.object({ action: z.enum(["approve", "cancel", "publish_now"]) });
export type SeoArticleAction = z.infer<typeof seoArticleActionSchema>["action"];

/** Conexión del blog de la marca (una por marca). */
export const seoConnectionSchema = z.discriminatedUnion("provider", [
  z.object({
    provider: z.literal("wordpress"),
    siteUrl: httpsUrl,
    username: z.string().trim().min(1).max(120),
    appPassword: z.string().trim().min(8).max(200),
  }),
  z.object({
    provider: z.literal("shopify"),
    shopDomain: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/),
    accessToken: z.string().trim().min(10).max(200),
    blogId: z.string().trim().regex(/^(gid:\/\/shopify\/Blog\/)?\d+$/),
  }),
  z.object({
    provider: z.literal("webhook"),
    url: httpsUrl,
    secret: z.string().trim().min(WEBHOOK_SECRET_MIN_CHARS).max(200).optional(),
  }),
  z.object({ provider: z.literal("custom"), blogPageUrl: httpsUrl }),
]);
export type SeoConnectionInput = z.infer<typeof seoConnectionSchema>;
