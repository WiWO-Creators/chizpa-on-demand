/**
 * Registro de eventos de Stripe procesados. Lo comparten el sitio y la
 * plataforma: la clave primaria es el ID del evento, así que reprocesar un
 * webhook repetido es un no-op.
 */
import { index, pgTable, text, timestamp } from "drizzle-orm/pg-core";

export const stripeEvents = pgTable(
  "stripe_events",
  {
    id: text("id").primaryKey(),
    type: text("type").notNull(),
    objectId: text("object_id"),
    processedAt: timestamp("processed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  // No es único: un mismo objeto recibe varios eventos del mismo tipo
  // (customer.subscription.updated). La idempotencia la da el ID del evento.
  (table) => [index("stripe_events_object_idx").on(table.objectId)],
);
