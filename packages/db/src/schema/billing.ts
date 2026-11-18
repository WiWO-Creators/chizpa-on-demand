/**
 * Registro de eventos de Stripe procesados. Lo comparten el sitio y la
 * plataforma: la clave primaria es el ID del evento, así que reprocesar un
 * webhook repetido es un no-op.
 */
import { pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

export const stripeEvents = pgTable(
  "stripe_events",
  {
    id: text("id").primaryKey(),
    type: text("type").notNull(),
    objectId: text("object_id"),
    processedAt: timestamp("processed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("stripe_events_type_object_unique").on(table.type, table.objectId)],
);
