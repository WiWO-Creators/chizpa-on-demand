/** Observabilidad propia: errores agrupados, eventos de producto y feature flags. */
import { boolean, index, integer, jsonb, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { id, timestamps, tstz } from "./_shared";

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
