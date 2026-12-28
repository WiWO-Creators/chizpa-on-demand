/** Observabilidad propia: errores agrupados, eventos de producto y feature flags. */
import { sql } from "drizzle-orm";
import { bigint, boolean, check, index, integer, jsonb, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { id, timestamps, tstz } from "./_shared";

export const PROVIDER_COST_OUTCOMES = ["succeeded", "failed"] as const;
export type ProviderCostOutcome = (typeof PROVIDER_COST_OUTCOMES)[number];

export const ERROR_APPS = ["app", "site", "agent", "worker", "browser"] as const;
export type ErrorApp = (typeof ERROR_APPS)[number];

export const ERROR_STATUSES = ["open", "resolved", "ignored"] as const;
export type ErrorStatus = (typeof ERROR_STATUSES)[number];

/**
 * Un grupo de errores por `fingerprint` y app. Cada ocurrencia repetida
 * incrementa `count` y actualiza `last_seen`; no se guarda una fila por evento.
 */
export const errorEvents = pgTable(
  "error_events",
  {
    id: id(),
    fingerprint: text("fingerprint").notNull(),
    app: text("app").$type<ErrorApp>().notNull(),
    /** SHA del despliegue de la última ocurrencia. */
    release: text("release"),
    environment: text("environment").notNull().default("production"),
    name: text("name").notNull(),
    message: text("message").notNull(),
    stack: text("stack"),
    /** Contexto de la última ocurrencia, con claves sensibles redactadas. */
    context: jsonb("context").$type<Record<string, unknown>>().notNull().default({}),
    count: integer("count").notNull().default(1),
    firstSeen: tstz("first_seen").notNull().defaultNow(),
    lastSeen: tstz("last_seen").notNull().defaultNow(),
    status: text("status").$type<ErrorStatus>().notNull().default("open"),
  },
  (t) => [
    uniqueIndex("error_events_fingerprint_app_idx").on(t.fingerprint, t.app),
    index("error_events_last_seen_idx").on(t.lastSeen),
    index("error_events_status_last_seen_idx").on(t.status, t.lastSeen),
  ],
);

/** Eventos de producto (sin PII sensible). `user_id`/`team_id`/`brand_id` son referencias blandas: sobreviven al borrado de la cuenta. */
export const productEvents = pgTable(
  "product_events",
  {
    id: id(),
    name: text("name").notNull(),
    props: jsonb("props").$type<Record<string, unknown>>().notNull().default({}),
    userId: text("user_id"),
    teamId: text("team_id"),
    brandId: uuid("brand_id"),
    ts: tstz("ts").notNull().defaultNow(),
  },
  (t) => [index("product_events_name_ts_idx").on(t.name, t.ts), index("product_events_user_idx").on(t.userId, t.ts)],
);

/**
 * Costo estimado del proveedor por job de generación, junto a los créditos que
 * se cobraron: base del panel de margen. Una fila por reserva (idempotente ante
 * reintentos). `team_id`, `brand_id` y `asset_id` son referencias blandas: el
 * costo sobrevive al borrado del asset o de la cuenta.
 */
export const providerCosts = pgTable(
  "provider_costs",
  {
    id: id(),
    /** Reserva del job; nula en costos propios sin cobro al usuario (revisión de imágenes). */
    reservationId: uuid("reservation_id"),
    teamId: text("team_id").notNull(),
    brandId: uuid("brand_id"),
    assetId: uuid("asset_id"),
    /** Operación de crédito del job (`chat_image`, `video_broll`…). */
    operation: text("operation").notNull(),
    /** Proveedor y modelo cuando se conocen (texto con tokens); `fake` en desarrollo. */
    provider: text("provider").notNull(),
    model: text("model"),
    /** Unidades facturadas por el proveedor (imágenes o segundos de video). */
    units: integer("units").notNull().default(1),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    /** Costo estimado en millonésimas de dólar (USD × 1 000 000). */
    costMicros: bigint("cost_micros", { mode: "number" }).notNull(),
    /** Créditos cobrados por el job en centésimas, para calcular el margen. */
    creditsHundredths: bigint("credits_hundredths", { mode: "number" }).notNull().default(0),
    /** `succeeded`: job entregado; `failed`: intento fallido (cuesta tokens aunque no se cobre). */
    outcome: text("outcome").$type<ProviderCostOutcome>().notNull().default("succeeded"),
    /** Job del proveedor externo (WiWo Lab) que originó el costo; base de la reconciliación diaria. */
    externalJobId: text("external_job_id"),
    /** Costo cobrado por el proveedor externo en milésimas de crédito suyo (`chargedMilli`). */
    externalCostMilli: bigint("external_cost_milli", { mode: "number" }),
    createdAt: tstz("created_at").notNull().defaultNow(),
  },
  (t) => [
    // Búsqueda por job externo al reconciliar con el proveedor.
    index("provider_costs_external_job_idx").on(t.externalJobId).where(sql`${t.externalJobId} is not null`),
    // Un costo exitoso por reserva; los intentos fallidos se acumulan (cada uno costó).
    uniqueIndex("provider_costs_reservation_idx").on(t.reservationId).where(sql`${t.outcome} = 'succeeded'`),
    check("provider_costs_outcome_check", sql`${t.outcome} in ('succeeded', 'failed')`),
    // Una fila por asset y operación para los costos sin reserva: reintentos no duplican.
    uniqueIndex("provider_costs_asset_operation_idx").on(t.assetId, t.operation).where(sql`${t.reservationId} is null`),
    index("provider_costs_team_created_idx").on(t.teamId, t.createdAt),
    // Purga por retención y reportes globales por rango de fechas.
    index("provider_costs_created_idx").on(t.createdAt),
  ],
);

/** Feature flags simples: global, por porcentaje determinista o por lista de equipos. */
export const featureFlags = pgTable("feature_flags", {
  key: text("key").primaryKey(),
  enabled: boolean("enabled").notNull().default(false),
  /** 0-100: porcentaje de usuarios (hash estable de flag+usuario) que lo ve. */
  rolloutPercent: integer("rollout_percent").notNull().default(100),
  /** Equipos que lo ven siempre que `enabled` sea true, sin importar el porcentaje. */
  teamsAllowlist: jsonb("teams_allowlist").$type<string[]>().notNull().default([]),
  description: text("description"),
  ...timestamps(),
});
