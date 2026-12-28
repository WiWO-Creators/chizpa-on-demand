/** Marcas, Brand DNA, identidad visual, productos, memoria y competencia. */
import { boolean, index, integer, jsonb, numeric, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { id, timestamps, tstz } from "./_shared";
import { organization, user } from "./auth";

export const brands = pgTable(
  "brands",
  {
    id: id(),
    teamId: text("team_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    description: text("description"),
    websiteUrl: text("website_url"),
    contentLanguage: text("content_language").notNull().default("es"),
    timezone: text("timezone").notNull().default("America/Santiago"),
    logoKey: text("logo_key"),
    iconColor: text("icon_color").notNull().default("#4f00be"),
    status: text("status").$type<"active" | "archived">().notNull().default("active"),
    onboardingStep: text("onboarding_step").notNull().default("website-url"),
    researchStatus: text("research_status").$type<"idle" | "running" | "done" | "failed">().notNull().default("idle"),
    researchError: text("research_error"),
    researchCompletedAt: tstz("research_completed_at"),
    dnaScore: integer("dna_score").notNull().default(0),
    zernioProfileId: text("zernio_profile_id"),
    deletedAt: tstz("deleted_at"),
    ...timestamps(),
  },
  (t) => [index("brands_team_idx").on(t.teamId, t.deletedAt)],
);

export const brandDna = pgTable("brand_dna", {
  brandId: uuid("brand_id")
    .primaryKey()
    .references(() => brands.id, { onDelete: "cascade" }),
  toneOfVoice: text("tone_of_voice"),
  slogan: text("slogan"),
  mission: text("mission"),
  values: text("values").array().notNull().default([]),
  useEmojis: boolean("use_emojis").notNull().default(true),
  copyExamplesGood: text("copy_examples_good").array().notNull().default([]),
  copyExamplesBad: text("copy_examples_bad").array().notNull().default([]),
  extraGuidelines: text("extra_guidelines"),
  whatYouSell: text("what_you_sell"),
  features: text("features").array().notNull().default([]),
  pricingModel: text("pricing_model"),
  subindustry: text("subindustry"),
  niches: text("niches").array().notNull().default([]),
  keywords: text("keywords").array().notNull().default([]),
  keywordsToAvoid: text("keywords_to_avoid").array().notNull().default([]),
  idealCustomer: text("ideal_customer"),
  targetAudience: text("target_audience"),
  painPoints: text("pain_points").array().notNull().default([]),
  motivators: text("motivators").array().notNull().default([]),
  uniqueSellingPoints: text("unique_selling_points").array().notNull().default([]),
  valuePropositions: text("value_propositions").array().notNull().default([]),
  differentiator: text("differentiator"),
  competitivePositioning: text("competitive_positioning"),
  competitiveInsights: text("competitive_insights"),
  emergingTrends: text("emerging_trends").array().notNull().default([]),
  ...timestamps(),
});

export const brandColors = pgTable(
  "brand_colors",
  {
    id: id(),
    brandId: uuid("brand_id")
      .notNull()
      .references(() => brands.id, { onDelete: "cascade" }),
    hex: text("hex").notNull(),
    usage: text("usage"),
    position: integer("position").notNull().default(0),
    ...timestamps(),
  },
  (t) => [index("brand_colors_brand_idx").on(t.brandId, t.position)],
);

export const customFonts = pgTable("custom_fonts", {
  id: id(),
  teamId: text("team_id")
    .notNull()
    .references(() => organization.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  fileKey: text("file_key").notNull(),
  ...timestamps(),
});

export const brandFonts = pgTable(
  "brand_fonts",
  {
    id: id(),
    brandId: uuid("brand_id")
      .notNull()
      .references(() => brands.id, { onDelete: "cascade" }),
    role: text("role").$type<"heading" | "body">().notNull(),
    googleFontName: text("google_font_name"),
    customFontId: uuid("custom_font_id").references(() => customFonts.id, { onDelete: "set null" }),
    ...timestamps(),
  },
  (t) => [uniqueIndex("brand_fonts_role_unique").on(t.brandId, t.role)],
);

export const brandPillars = pgTable(
  "brand_pillars",
  {
    id: id(),
    brandId: uuid("brand_id")
      .notNull()
      .references(() => brands.id, { onDelete: "cascade" }),
    pillar: text("pillar").$type<"ads" | "socials" | "emails" | "seo">().notNull(),
    ...timestamps(),
  },
  (t) => [uniqueIndex("brand_pillars_unique").on(t.brandId, t.pillar)],
);

export const brandProducts = pgTable(
  "brand_products",
  {
    id: id(),
    brandId: uuid("brand_id")
      .notNull()
      .references(() => brands.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    description: text("description"),
    price: numeric("price", { precision: 12, scale: 2 }),
    currency: text("currency"),
    url: text("url"),
    images: jsonb("images").$type<string[]>().notNull().default([]),
    ...timestamps(),
  },
  (t) => [index("brand_products_brand_idx").on(t.brandId)],
);

export const brandMemories = pgTable(
  "brand_memories",
  {
    id: id(),
    brandId: uuid("brand_id")
      .notNull()
      .references(() => brands.id, { onDelete: "cascade" }),
    scope: text("scope")
      .$type<"image" | "video" | "email" | "newsletter" | "social" | "ads" | "seo" | "general">()
      .notNull()
      .default("general"),
    content: text("content").notNull(),
    ...timestamps(),
  },
  (t) => [index("brand_memories_brand_idx").on(t.brandId, t.scope)],
);

export const brandCompetitors = pgTable(
  "brand_competitors",
  {
    id: id(),
    brandId: uuid("brand_id")
      .notNull()
      .references(() => brands.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    domain: text("domain"),
    description: text("description"),
    isUserAdded: boolean("is_user_added").notNull().default(false),
    facebookPageId: text("facebook_page_id"),
    facebookPageUrl: text("facebook_page_url"),
    facebookPageImageUrl: text("facebook_page_image_url"),
    instagramUsername: text("instagram_username"),
    instagramFollowers: integer("instagram_followers"),
    facebookFollowers: integer("facebook_followers"),
    adsScrapeStatus: text("ads_scrape_status").$type<"idle" | "running" | "done" | "failed">().notNull().default("idle"),
    adsScrapeError: text("ads_scrape_error"),
    adsScrapedAt: tstz("ads_scraped_at"),
    ...timestamps(),
  },
  (t) => [index("brand_competitors_brand_idx").on(t.brandId)],
);

export const competitorAds = pgTable(
  "competitor_ads",
  {
    id: id(),
    competitorId: uuid("competitor_id")
      .notNull()
      .references(() => brandCompetitors.id, { onDelete: "cascade" }),
    externalId: text("external_id"),
    pageName: text("page_name"),
    body: text("body"),
    linkTitle: text("link_title"),
    ctaText: text("cta_text"),
    imageUrls: jsonb("image_urls").$type<string[]>().notNull().default([]),
    videoUrl: text("video_url"),
    previewImageUrl: text("preview_image_url"),
    /** Copia de la vista previa en el bucket (las URLs de Meta caducan). */
    previewKey: text("preview_key"),
    snapshotUrl: text("snapshot_url"),
    durationDays: integer("duration_days"),
    /** Inicio de la circulación: de aquí sale «Activo hace N días». */
    startedAt: tstz("started_at"),
    ...timestamps(),
  },
  (t) => [uniqueIndex("competitor_ads_external_unique").on(t.competitorId, t.externalId)],
);

export const brandAudiences = pgTable("brand_audiences", {
  id: id(),
  brandId: uuid("brand_id")
    .notNull()
    .references(() => brands.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  definition: jsonb("definition").$type<Record<string, unknown>>().notNull().default({}),
  ...timestamps(),
});
