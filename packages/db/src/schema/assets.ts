/** Creativos, librería, subidas y variaciones. */
import { sql } from "drizzle-orm";
import { boolean, index, integer, jsonb, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { id, timestamps, tstz } from "./_shared";
import { organization, user } from "./auth";
import { brands } from "./brands";
import { threads } from "./agent";

export type AssetType = "image" | "carousel" | "video" | "email" | "blog";
export type AssetStatus = "pending" | "processing" | "ready" | "failed";

export const creativeAssets = pgTable(
  "creative_assets",
  {
    id: id(),
    brandId: uuid("brand_id")
      .notNull()
      .references(() => brands.id, { onDelete: "cascade" }),
    teamId: text("team_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    assetType: text("asset_type").$type<AssetType>().notNull(),
    status: text("status").$type<AssetStatus>().notNull().default("pending"),
    title: text("title"),
    fileKey: text("file_key"),
    thumbKey: text("thumb_key"),
    mime: text("mime"),
    width: integer("width"),
    height: integer("height"),
    aspectRatio: text("aspect_ratio"),
    durationMs: integer("duration_ms"),
    prompt: text("prompt"),
    generationMethod: text("generation_method").notNull().default("chat"),
    generationParams: jsonb("generation_params").$type<Record<string, unknown>>().notNull().default({}),
    sourceThreadId: uuid("source_thread_id").references(() => threads.id, { onDelete: "set null" }),
    error: text("error"),
    isFavourite: boolean("is_favourite").notNull().default(false),
    isLibraryVisible: boolean("is_library_visible").notNull().default(true),
    viewedAt: tstz("viewed_at"),
    /** Token del enlace público `/share/{token}`; null = no compartido. */
    shareToken: text("share_token"),
    deletedAt: tstz("deleted_at"),
    ...timestamps(),
  },
  (t) => [
    index("creative_assets_library_idx").on(t.brandId, t.deletedAt, t.assetType, t.createdAt.desc()),
    index("creative_assets_trash_idx").on(t.deletedAt).where(sql`${t.deletedAt} is not null`),
    uniqueIndex("creative_assets_share_token_idx").on(t.shareToken).where(sql`${t.shareToken} is not null`),
  ],
);

export const carouselSlides = pgTable(
  "carousel_slides",
  {
    id: id(),
    assetId: uuid("asset_id")
      .notNull()
      .references(() => creativeAssets.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    imageAssetId: uuid("image_asset_id")
      .notNull()
      .references(() => creativeAssets.id, { onDelete: "cascade" }),
    ...timestamps(),
  },
  (t) => [uniqueIndex("carousel_slides_position_unique").on(t.assetId, t.position)],
);

export const emailAssets = pgTable("email_assets", {
  assetId: uuid("asset_id")
    .primaryKey()
    .references(() => creativeAssets.id, { onDelete: "cascade" }),
  subject: text("subject").notNull().default(""),
  preheader: text("preheader").notNull().default(""),
  html: text("html").notNull().default(""),
  ...timestamps(),
});

export const blogAssets = pgTable("blog_assets", {
  assetId: uuid("asset_id")
    .primaryKey()
    .references(() => creativeAssets.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  metaTitle: text("meta_title"),
  metaDescription: text("meta_description"),
  slug: text("slug"),
  bodyMd: text("body_md").notNull().default(""),
  coverAssetId: uuid("cover_asset_id").references(() => creativeAssets.id, { onDelete: "set null" }),
  liveUrl: text("live_url"),
  ...timestamps(),
});

export const assetVariations = pgTable(
  "asset_variations",
  {
    id: id(),
    baseAssetId: uuid("base_asset_id")
      .notNull()
      .references(() => creativeAssets.id, { onDelete: "cascade" }),
    variantAssetId: uuid("variant_asset_id")
      .notNull()
      .references(() => creativeAssets.id, { onDelete: "cascade" }),
    ...timestamps(),
  },
  (t) => [uniqueIndex("asset_variations_unique").on(t.baseAssetId, t.variantAssetId)],
);

export const uploads = pgTable(
  "uploads",
  {
    id: id(),
    teamId: text("team_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    brandId: uuid("brand_id").references(() => brands.id, { onDelete: "cascade" }),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    purpose: text("purpose").$type<"asset" | "logo" | "product" | "attachment" | "font">().notNull(),
    fileKey: text("file_key").notNull(),
    fileName: text("file_name").notNull(),
    mime: text("mime").notNull(),
    size: integer("size").notNull(),
    status: text("status").$type<"pending" | "ready" | "rejected">().notNull().default("pending"),
    ...timestamps(),
  },
  (t) => [uniqueIndex("uploads_file_key_unique").on(t.fileKey)],
);
