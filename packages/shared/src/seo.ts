import { z } from "zod";

/** Destinos donde se publican los artículos del blog. */
export const SEO_PROVIDERS = ["wordpress", "shopify", "webhook", "custom"] as const;
export type SeoProvider = (typeof SEO_PROVIDERS)[number];

/**
 * Ciclo del calendario: `idea` (propuesta por aprobar) → `writing` (la IA
 * redacta) → `draft` (por revisar) → `scheduled` → `publishing` → `published`.
 */
export const SEO_ARTICLE_STATUSES = [
  "idea",
  "writing",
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

/** Enfoques de un artículo SEO (Holo: `seo.create.wizard.format.angles`). */
export const SEO_ARTICLE_FORMATS = ["listicle", "how_to", "comparison", "best_of", "case_study", "beginner", "faq", "alternatives"] as const;
export type SeoArticleFormat = (typeof SEO_ARTICLE_FORMATS)[number];

/** Artículos por semana que propone el plan. */
export const SEO_POSTS_PER_WEEK_MAX = 7;
/** Semanas que cubre cada plan de ideas. */
export const SEO_PLAN_WEEKS = 2;

/** Configuración del plan: cuántos artículos por semana. */
export const seoPlanSchema = z.object({ postsPerWeek: z.number().int().min(1).max(SEO_POSTS_PER_WEEK_MAX) });
export type SeoPlanInput = z.infer<typeof seoPlanSchema>;

/** Automatizaciones del calendario SEO (Holo: `seo.calendar.automations`). */
export const seoAutomationsSchema = seoPlanSchema.extend({
  autoIdeas: z.boolean(),
  autoWrite: z.boolean(),
  autoApprove: z.boolean(),
});
export type SeoAutomationsInput = z.infer<typeof seoAutomationsSchema>;

/**
 * Cambios de un artículo: fecha, datos de la idea o contenido del blog. Los
 * campos del blog solo aplican cuando ya está escrito.
 */
export const updateSeoArticleSchema = z
  .object({
    scheduledAt: z.iso.datetime({ offset: true }),
    topic: z.string().trim().min(3).max(200),
    keyword: z.string().trim().max(120),
    format: z.enum(SEO_ARTICLE_FORMATS),
    title: z.string().trim().min(1).max(200),
    metaTitle: z.string().trim().max(70),
    metaDescription: z.string().trim().max(170),
    slug: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    bodyMd: z.string().min(1).max(100_000),
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, { message: "Nada que cambiar." });
export type UpdateSeoArticleInput = z.infer<typeof updateSeoArticleSchema>;

/** Campos de `updateSeoArticleSchema` que editan el blog escrito. */
export const SEO_BLOG_FIELDS = ["title", "metaTitle", "metaDescription", "slug", "bodyMd"] as const;

/** Acciones de estado sobre un artículo. `mark_published` acepta la URL publicada. */
export const seoArticleActionSchema = z.object({
  action: z.enum(["approve", "cancel", "publish_now", "mark_published"]),
  liveUrl: z.url({ protocol: /^https?$/ }).max(2_000).optional(),
});
export type SeoArticleAction = z.infer<typeof seoArticleActionSchema>["action"];

const shopifyDomain = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/);
const shopifyBlogId = z.string().trim().regex(/^(gid:\/\/shopify\/Blog\/)?\d+$/);

/** Inicio del OAuth del blog: WordPress.com o una tienda Shopify. */
export const siteOAuthStartSchema = z.discriminatedUnion("platform", [
  z.object({ platform: z.literal("wordpress") }),
  z.object({ platform: z.literal("shopify"), shopDomain: shopifyDomain }),
]);
export type SiteOAuthStart = z.infer<typeof siteOAuthStartSchema>;

/** Blog de Shopify elegido tras el OAuth. */
export const selectShopifyBlogSchema = z.object({ blogId: shopifyBlogId });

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
    shopDomain: shopifyDomain,
    accessToken: z.string().trim().min(10).max(200),
    blogId: shopifyBlogId,
  }),
  z.object({
    provider: z.literal("webhook"),
    url: httpsUrl,
    secret: z.string().trim().min(WEBHOOK_SECRET_MIN_CHARS).max(200).optional(),
  }),
  z.object({ provider: z.literal("custom"), blogPageUrl: httpsUrl }),
]);
export type SeoConnectionInput = z.infer<typeof seoConnectionSchema>;
