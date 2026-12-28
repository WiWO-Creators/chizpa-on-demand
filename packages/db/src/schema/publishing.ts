/** Integraciones, posts sociales, artículos SEO, tareas programadas y Ads. */
import { sql } from "drizzle-orm";
import { bigint, boolean, date, index, integer, jsonb, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { id, timestamps, tstz } from "./_shared";
import { user } from "./auth";
import { brands } from "./brands";
import { blogAssets, creativeAssets } from "./assets";
import { threads } from "./agent";

/**
 * Proveedor de una cuenta. Las redes sociales son un conjunto abierto (cualquier
 * red que soporte Zernio); la columna es texto, sin migración al sumar una.
 */
export type IntegrationProvider =
  | "meta_ads"
  | "wordpress"
  | "shopify"
  | "webhook"
  | "custom"
  | (string & Record<never, never>);

export const integrationAccounts = pgTable(
  "integration_accounts",
  {
    id: id(),
    brandId: uuid("brand_id")
      .notNull()
      .references(() => brands.id, { onDelete: "cascade" }),
    provider: text("provider").$type<IntegrationProvider>().notNull(),
    externalAccountId: text("external_account_id"),
    displayName: text("display_name"),
    avatarUrl: text("avatar_url"),
    status: text("status").$type<"connected" | "expired" | "error" | "disconnected">().notNull().default("connected"),
    settings: jsonb("settings").$type<Record<string, unknown>>().notNull().default({}),
    /** Credenciales cifradas (AES-256-GCM) con la versión de clave como prefijo. */
    credentialsEnc: text("credentials_enc"),
    tokenExpiresAt: tstz("token_expires_at"),
    ...timestamps(),
  },
  (t) => [
    index("integration_accounts_brand_idx").on(t.brandId, t.provider),
    uniqueIndex("integration_accounts_external_unique").on(t.brandId, t.provider, t.externalAccountId),
  ],
);

export type SocialPostStatus =
  | "draft"
  | "needs_review"
  | "scheduled"
  | "publishing"
  | "published"
  | "failed"
  | "partial";

export const socialPosts = pgTable(
  "social_posts",
  {
    id: id(),
    brandId: uuid("brand_id")
      .notNull()
      .references(() => brands.id, { onDelete: "cascade" }),
    accountId: uuid("account_id").references(() => integrationAccounts.id, { onDelete: "set null" }),
    platform: text("platform").notNull(),
    postType: text("post_type").$type<"feed" | "reel" | "story" | "carousel">().notNull().default("feed"),
    caption: text("caption").notNull().default(""),
    status: text("status").$type<SocialPostStatus>().notNull().default("needs_review"),
    scheduledAt: tstz("scheduled_at"),
    publishedAt: tstz("published_at"),
    externalPostId: text("external_post_id"),
    externalUrl: text("external_url"),
    error: text("error"),
    sourceThreadId: uuid("source_thread_id").references(() => threads.id, { onDelete: "set null" }),
    ...timestamps(),
  },
  (t) => [
    index("social_posts_calendar_idx").on(t.brandId, t.scheduledAt),
    index("social_posts_scheduled_idx").on(t.scheduledAt).where(sql`${t.status} = 'scheduled'`),
  ],
);

export const socialPostAssets = pgTable(
  "social_post_assets",
  {
    id: id(),
    postId: uuid("post_id")
      .notNull()
      .references(() => socialPosts.id, { onDelete: "cascade" }),
    assetId: uuid("asset_id")
      .notNull()
      .references(() => creativeAssets.id, { onDelete: "cascade" }),
    position: integer("position").notNull().default(0),
    ...timestamps(),
  },
  (t) => [uniqueIndex("social_post_assets_unique").on(t.postId, t.assetId)],
);

export const seoConnections = pgTable("seo_connections", {
  id: id(),
  brandId: uuid("brand_id")
    .notNull()
    .unique()
    .references(() => brands.id, { onDelete: "cascade" }),
  provider: text("provider").$type<"wordpress" | "shopify" | "webhook" | "custom">().notNull(),
  accountId: uuid("account_id").references(() => integrationAccounts.id, { onDelete: "set null" }),
  config: jsonb("config").$type<Record<string, unknown>>().notNull().default({}),
  secretEnc: text("secret_enc"),
  canAutoPublish: boolean("can_auto_publish").notNull().default(true),
  ...timestamps(),
});

export const seoArticles = pgTable(
  "seo_articles",
  {
    id: id(),
    brandId: uuid("brand_id")
      .notNull()
      .references(() => brands.id, { onDelete: "cascade" }),
    blogAssetId: uuid("blog_asset_id").references(() => blogAssets.assetId, { onDelete: "set null" }),
    topic: text("topic").notNull(),
    keyword: text("keyword"),
    /** Enfoque del artículo (`SEO_ARTICLE_FORMATS`). */
    format: text("format"),
    outline: jsonb("outline").$type<string[]>().notNull().default([]),
    status: text("status")
      .$type<"idea" | "writing" | "outline" | "draft" | "approved" | "scheduled" | "publishing" | "published" | "failed">()
      .notNull()
      .default("idea"),
    scheduledAt: tstz("scheduled_at"),
    publishedAt: tstz("published_at"),
    liveUrl: text("live_url"),
    error: text("error"),
    ...timestamps(),
  },
  (t) => [index("seo_articles_calendar_idx").on(t.brandId, t.scheduledAt)],
);

export const seoPlans = pgTable("seo_plans", {
  brandId: uuid("brand_id")
    .primaryKey()
    .references(() => brands.id, { onDelete: "cascade" }),
  postsPerWeek: integer("posts_per_week").notNull().default(1),
  playbook: text("playbook").notNull().default(""),
  topics: jsonb("topics").$type<string[]>().notNull().default([]),
  /** Cada lunes propone las ideas de la semana siguiente. */
  autoIdeas: boolean("auto_ideas").notNull().default(false),
  /** Escribe las ideas de los próximos siete días. */
  autoWrite: boolean("auto_write").notNull().default(false),
  /** Programa los artículos escritos en su fecha (requiere blog conectado). */
  autoApprove: boolean("auto_approve").notNull().default(false),
  /** Quien configuró las automatizaciones: a su nombre se reservan los créditos. */
  automationsBy: text("automations_by").references(() => user.id, { onDelete: "set null" }),
  /** Última pasada semanal de ideas. */
  ideasRunAt: tstz("ideas_run_at"),
  ...timestamps(),
});

export const scheduledTasks = pgTable(
  "scheduled_tasks",
  {
    id: id(),
    brandId: uuid("brand_id")
      .notNull()
      .references(() => brands.id, { onDelete: "cascade" }),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    prompt: text("prompt").notNull(),
    /** Cron de 5 campos evaluado en `timezone`. */
    cronExpression: text("cron_expression").notNull(),
    timezone: text("timezone").notNull(),
    status: text("status").$type<"active" | "paused">().notNull().default("active"),
    /** Control de concurrencia optimista para ediciones. */
    revision: integer("revision").notNull().default(1),
    templateId: text("template_id"),
    nextRunAt: tstz("next_run_at"),
    lastRunAt: tstz("last_run_at"),
    ...timestamps(),
  },
  (t) => [
    index("scheduled_tasks_brand_idx").on(t.brandId),
    index("scheduled_tasks_due_idx").on(t.nextRunAt).where(sql`${t.status} = 'active'`),
  ],
);

export const scheduledTaskRuns = pgTable(
  "scheduled_task_runs",
  {
    id: id(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => scheduledTasks.id, { onDelete: "cascade" }),
    threadId: uuid("thread_id").references(() => threads.id, { onDelete: "set null" }),
    status: text("status").$type<"running" | "done" | "failed">().notNull().default("running"),
    startedAt: tstz("started_at").notNull().defaultNow(),
    finishedAt: tstz("finished_at"),
    error: text("error"),
  },
  (t) => [index("scheduled_task_runs_task_idx").on(t.taskId, t.startedAt)],
);

export const adAccounts = pgTable("ad_accounts", {
  id: id(),
  brandId: uuid("brand_id")
    .notNull()
    .unique()
    .references(() => brands.id, { onDelete: "cascade" }),
  integrationAccountId: uuid("integration_account_id").references(() => integrationAccounts.id, { onDelete: "set null" }),
  externalId: text("external_id").notNull(),
  name: text("name"),
  currency: text("currency").notNull().default("USD"),
  timezone: text("timezone"),
  /** Mínimo diario de Meta, en unidades enteras de `currency`. */
  minimumDailyBudget: integer("minimum_daily_budget").notNull().default(1),
  billingVerified: boolean("billing_verified").notNull().default(false),
  facebookPageId: text("facebook_page_id"),
  pixelId: text("pixel_id"),
  lastSyncedAt: tstz("last_synced_at"),
  ...timestamps(),
});

export const adCampaigns = pgTable(
  "ad_campaigns",
  {
    id: id(),
    adAccountId: uuid("ad_account_id")
      .notNull()
      .references(() => adAccounts.id, { onDelete: "cascade" }),
    externalId: text("external_id").notNull(),
    name: text("name").notNull(),
    objective: text("objective"),
    status: text("status").notNull(),
    /** Presupuesto diario en unidades enteras de la moneda de la cuenta. */
    dailyBudget: integer("daily_budget"),
    adSetExternalId: text("ad_set_external_id"),
    adExternalIds: jsonb("ad_external_ids").$type<string[]>().notNull().default([]),
    createdByChizpa: boolean("created_by_chizpa").notNull().default(false),
    ...timestamps(),
  },
  (t) => [uniqueIndex("ad_campaigns_external_unique").on(t.adAccountId, t.externalId)],
);

export const adDrafts = pgTable("ad_drafts", {
  id: id(),
  brandId: uuid("brand_id")
    .notNull()
    .references(() => brands.id, { onDelete: "cascade" }),
  createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
  step: integer("step").notNull().default(1),
  state: jsonb("state").$type<Record<string, unknown>>().notNull().default({}),
  status: text("status").$type<"editing" | "launching" | "launched" | "failed">().notNull().default("editing"),
  error: text("error"),
  /** Campaña creada al lanzar. */
  campaignId: uuid("campaign_id").references(() => adCampaigns.id, { onDelete: "set null" }),
  ...timestamps(),
});

export const adInsightsDaily = pgTable(
  "ad_insights_daily",
  {
    id: id(),
    adAccountId: uuid("ad_account_id")
      .notNull()
      .references(() => adAccounts.id, { onDelete: "cascade" }),
    day: date("day").notNull(),
    campaignExternalId: text("campaign_external_id").notNull(),
    spendMinor: bigint("spend_minor", { mode: "number" }).notNull().default(0),
    impressions: integer("impressions").notNull().default(0),
    linkClicks: integer("link_clicks").notNull().default(0),
    ...timestamps(),
  },
  (t) => [uniqueIndex("ad_insights_daily_unique").on(t.adAccountId, t.day, t.campaignExternalId)],
);

/**
 * Eventos de webhook de Zernio ya procesados. La clave es el ID del evento
 * (`id` del cuerpo / `X-Zernio-Event-Id`), idéntico en cada reintento: repetirlo es un no-op.
 */
export const webhookEvents = pgTable("webhook_events", {
  id: text("id").primaryKey(),
  type: text("type").notNull(),
  processedAt: tstz("processed_at").notNull().defaultNow(),
});
