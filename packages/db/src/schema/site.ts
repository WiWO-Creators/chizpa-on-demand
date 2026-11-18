/**
 * Tablas del sitio Chizpa.com (pedidos on-demand), portadas desde el esquema
 * SQLite original al dialecto Postgres. El sitio todavía usa Stripe como
 * fuente de verdad; estas tablas quedan listas para cuando se conecte la base.
 */
import { index, integer, pgSchema, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

export const site = pgSchema("site");

const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
};

export const orders = site.table(
  "orders",
  {
    id: text("id").primaryKey(),
    humanCode: text("human_code").notNull(),
    serviceId: text("service_id").notNull(),
    projectIdea: text("project_idea").notNull(),
    customerEmail: text("customer_email").notNull(),
    briefJson: text("brief_json").notNull(),
    scopeSnapshotJson: text("scope_snapshot_json").notNull(),
    chizpaScore: integer("chizpa_score").notNull(),
    amountCents: integer("amount_cents").notNull(),
    currency: text("currency").notNull().default("usd"),
    paymentStatus: text("payment_status").notNull().default("unpaid"),
    briefStatus: text("brief_status").notNull().default("submitted"),
    workStatus: text("work_status").notNull().default("blocked"),
    stripeSessionId: text("stripe_session_id"),
    stripePaymentIntentId: text("stripe_payment_intent_id"),
    slaStartedAt: timestamp("sla_started_at", { withTimezone: true }),
    dueAt: timestamp("due_at", { withTimezone: true }),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    ...timestamps,
  },
  (table) => [
    uniqueIndex("orders_human_code_unique").on(table.humanCode),
    uniqueIndex("orders_stripe_session_unique").on(table.stripeSessionId),
    index("orders_customer_email_idx").on(table.customerEmail),
    index("orders_work_status_idx").on(table.workStatus),
    index("orders_due_at_idx").on(table.dueAt),
  ],
);

export const orderEvents = site.table(
  "order_events",
  {
    id: text("id").primaryKey(),
    orderId: text("order_id")
      .notNull()
      .references(() => orders.id),
    type: text("type").notNull(),
    message: text("message").notNull(),
    createdAt: timestamps.createdAt,
  },
  (table) => [index("order_events_order_idx").on(table.orderId, table.createdAt)],
);

export const outboxEvents = site.table(
  "outbox_events",
  {
    id: text("id").primaryKey(),
    orderId: text("order_id").references(() => orders.id),
    type: text("type").notNull(),
    payloadJson: text("payload_json").notNull(),
    status: text("status").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    createdAt: timestamps.createdAt,
  },
  (table) => [index("outbox_pending_idx").on(table.status, table.createdAt)],
);

export const orderFiles = site.table(
  "order_files",
  {
    id: text("id").primaryKey(),
    orderId: text("order_id")
      .notNull()
      .references(() => orders.id),
    objectKey: text("object_key").notNull(),
    originalName: text("original_name").notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    status: text("status").notNull().default("scan_pending"),
    createdAt: timestamps.createdAt,
  },
  (table) => [
    uniqueIndex("order_files_object_key_unique").on(table.objectKey),
    index("order_files_order_idx").on(table.orderId),
  ],
);
