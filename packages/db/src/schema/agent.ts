/** Hilos del agente, ítems persistidos y solicitudes de aprobación. */
import { index, integer, jsonb, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { id, timestamps, tstz } from "./_shared";
import { organization, user } from "./auth";
import { brands } from "./brands";

export type ThreadStatus = "idle" | "running" | "awaiting_input" | "stopped" | "error";
export type ThreadItemType =
  | "user_message"
  | "assistant_message"
  | "task"
  | "widget"
  | "structured_input"
  | "tool_call"
  | "tool_result";

export const threads = pgTable(
  "threads",
  {
    id: id(),
    brandId: uuid("brand_id")
      .notNull()
      .references(() => brands.id, { onDelete: "cascade" }),
    teamId: text("team_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    title: text("title").notNull().default(""),
    status: text("status").$type<ThreadStatus>().notNull().default("idle"),
    origin: text("origin").notNull().default("chat"),
    summary: text("summary"),
    lastSeq: integer("last_seq").notNull().default(0),
    lastItemAt: tstz("last_item_at"),
    ...timestamps(),
  },
  (t) => [index("threads_brand_idx").on(t.brandId, t.lastItemAt)],
);

export const threadItems = pgTable(
  "thread_items",
  {
    id: id(),
    threadId: uuid("thread_id")
      .notNull()
      .references(() => threads.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    type: text("type").$type<ThreadItemType>().notNull(),
    status: text("status").notNull().default("done"),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    ...timestamps(),
  },
  (t) => [uniqueIndex("thread_items_seq_unique").on(t.threadId, t.seq)],
);

export const agentActionRequests = pgTable(
  "agent_action_requests",
  {
    id: id(),
    threadId: uuid("thread_id")
      .notNull()
      .references(() => threads.id, { onDelete: "cascade" }),
    kind: text("kind").$type<"publish" | "schedule" | "launch_ad" | "spend_credits" | "create_task" | "disconnect">().notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    /** `executed`: la tool ya usó la aprobación; no se puede reutilizar. */
    status: text("status").$type<"pending" | "approved" | "rejected" | "expired" | "executed">().notNull().default("pending"),
    decidedBy: text("decided_by").references(() => user.id, { onDelete: "set null" }),
    decidedAt: tstz("decided_at"),
    ...timestamps(),
  },
  (t) => [index("agent_action_requests_thread_idx").on(t.threadId, t.status)],
);
