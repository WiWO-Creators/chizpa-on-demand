/** Actividad, notificaciones y encuestas. */
import { index, integer, jsonb, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { id, timestamps, tstz } from "./_shared";
import { organization, user } from "./auth";
import { brands } from "./brands";

export const activityLogs = pgTable(
  "activity_logs",
  {
    id: id(),
    teamId: text("team_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    brandId: uuid("brand_id").references(() => brands.id, { onDelete: "cascade" }),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    actor: text("actor").$type<"user" | "agent" | "system">().notNull().default("user"),
    action: text("action").notNull(),
    subjectType: text("subject_type"),
    subjectId: text("subject_id"),
    /** Minutos de trabajo humano estimados que ahorró la acción. */
    minutesSaved: integer("minutes_saved").notNull().default(0),
    meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: tstz("created_at").notNull().defaultNow(),
  },
  (t) => [index("activity_logs_team_idx").on(t.teamId, t.createdAt), index("activity_logs_brand_idx").on(t.brandId, t.createdAt)],
);

export const notifications = pgTable(
  "notifications",
  {
    id: id(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    teamId: text("team_id").references(() => organization.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    seenAt: tstz("seen_at"),
    ...timestamps(),
  },
  (t) => [index("notifications_user_idx").on(t.userId, t.seenAt)],
);

export const surveyResponses = pgTable(
  "survey_responses",
  {
    id: id(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    survey: text("survey").notNull(),
    score: integer("score"),
    comment: text("comment"),
    dismissed: integer("dismissed").notNull().default(0),
    ...timestamps(),
  },
  (t) => [uniqueIndex("survey_responses_user_survey_idx").on(t.userId, t.survey)],
);
