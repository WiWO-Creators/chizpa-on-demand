/**
 * Planes, suscripciones, créditos (ledger) y facturación.
 * Los créditos se guardan en centésimas enteras (`*_hundredths`) para evitar
 * errores de punto flotante con costos como 1,67/s.
 */
import { sql } from "drizzle-orm";
import { bigint, boolean, check, index, integer, jsonb, numeric, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { id, timestamps, tstz } from "./_shared";
import { organization, user } from "./auth";

export const plans = pgTable("plans", {
  id: id(),
  code: text("code").notNull().unique(),
  tier: integer("tier").notNull(),
  name: text("name").notNull(),
  monthlyCredits: integer("monthly_credits").notNull(),
  dailyBonusCredits: integer("daily_bonus_credits").notNull().default(0),
  /** null = ilimitado. */
  maxBrands: integer("max_brands"),
  maxMembers: integer("max_members"),
  maxParallelJobs: integer("max_parallel_jobs").notNull().default(2),
  allowsExtraCredits: boolean("allows_extra_credits").notNull().default(false),
  rollover: boolean("rollover").notNull().default(false),
  features: jsonb("features").$type<string[]>().notNull().default([]),
  isActive: boolean("is_active").notNull().default(true),
  ...timestamps(),
});

export type Cadence = "month" | "quarter" | "semester" | "year";

export const planPrices = pgTable(
  "plan_prices",
  {
    id: id(),
    planId: uuid("plan_id")
      .notNull()
      .references(() => plans.id, { onDelete: "cascade" }),
    cadence: text("cadence").$type<Cadence>().notNull(),
    stripePriceId: text("stripe_price_id").unique(),
    amountMinor: integer("amount_minor").notNull(),
    currency: text("currency").notNull().default("usd"),
    isActive: boolean("is_active").notNull().default(true),
    ...timestamps(),
  },
  (t) => [uniqueIndex("plan_prices_plan_cadence_unique").on(t.planId, t.cadence, t.currency)],
);

export type SubscriptionStatus = "trialing" | "active" | "past_due" | "paused" | "canceled" | "incomplete";

export const subscriptions = pgTable(
  "subscriptions",
  {
    id: id(),
    teamId: text("team_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    planId: uuid("plan_id")
      .notNull()
      .references(() => plans.id),
    cadence: text("cadence").$type<Cadence>().notNull(),
    status: text("status").$type<SubscriptionStatus>().notNull(),
    stripeSubscriptionId: text("stripe_subscription_id").unique(),
    currentPeriodStart: tstz("current_period_start"),
    currentPeriodEnd: tstz("current_period_end"),
    cancelAt: tstz("cancel_at"),
    pausedAt: tstz("paused_at"),
    extraRecurringCredits: integer("extra_recurring_credits").notNull().default(0),
    pendingPlanId: uuid("pending_plan_id").references(() => plans.id),
    pendingCadence: text("pending_cadence").$type<Cadence>(),
    /** Subscription Schedule de Stripe que aplicará el cambio agendado; solo ese schedule puede limpiarlo. */
    pendingScheduleId: text("pending_schedule_id"),
    /**
     * Inicio del último periodo cuya factura se pagó. Una pausa anula la factura de
     * renovación: al reanudar el periodo en curso no está pagado y no da créditos.
     */
    paidPeriodStart: tstz("paid_period_start"),
    ...timestamps(),
  },
  (t) => [uniqueIndex("subscriptions_team_unique").on(t.teamId)],
);

export const creditCosts = pgTable("credit_costs", {
  id: id(),
  operation: text("operation").notNull().unique(),
  unit: text("unit").$type<"each" | "second">().notNull().default("each"),
  cost: numeric("cost", { precision: 10, scale: 2 }).notNull(),
  description: text("description").notNull(),
  isActive: boolean("is_active").notNull().default(true),
  ...timestamps(),
});

export type GrantSource = "plan" | "daily_bonus" | "topup" | "referral" | "admin" | "trial" | "extra";

export const creditGrants = pgTable(
  "credit_grants",
  {
    id: id(),
    teamId: text("team_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    source: text("source").$type<GrantSource>().notNull(),
    grantedHundredths: bigint("granted_hundredths", { mode: "number" }).notNull(),
    remainingHundredths: bigint("remaining_hundredths", { mode: "number" }).notNull(),
    availableFrom: tstz("available_from").notNull().defaultNow(),
    expiresAt: tstz("expires_at"),
    /** Referencia idempotente: stripe:invoice:…, daily:2026-11-18, etc. */
    ref: text("ref").notNull(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("credit_grants_ref_unique").on(t.teamId, t.ref),
    index("credit_grants_open_idx").on(t.teamId, t.expiresAt).where(sql`${t.remainingHundredths} > 0`),
    check("credit_grants_remaining_non_negative", sql`${t.remainingHundredths} >= 0`),
  ],
);

export const creditReservations = pgTable(
  "credit_reservations",
  {
    id: id(),
    teamId: text("team_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    operation: text("operation").notNull(),
    amountHundredths: bigint("amount_hundredths", { mode: "number" }).notNull(),
    status: text("status").$type<"held" | "captured" | "released">().notNull().default("held"),
    ref: text("ref").notNull(),
    expiresAt: tstz("expires_at").notNull(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("credit_reservations_ref_unique").on(t.teamId, t.ref),
    index("credit_reservations_held_idx").on(t.expiresAt).where(sql`${t.status} = 'held'`),
  ],
);

export type CreditTxType = "grant" | "reserve" | "capture" | "release" | "expire" | "adjust";

export const creditTransactions = pgTable(
  "credit_transactions",
  {
    id: id(),
    teamId: text("team_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    type: text("type").$type<CreditTxType>().notNull(),
    amountHundredths: bigint("amount_hundredths", { mode: "number" }).notNull(),
    balanceAfterHundredths: bigint("balance_after_hundredths", { mode: "number" }).notNull(),
    grantId: uuid("grant_id").references(() => creditGrants.id, { onDelete: "set null" }),
    reservationId: uuid("reservation_id").references(() => creditReservations.id, { onDelete: "set null" }),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    note: text("note"),
    createdAt: tstz("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("credit_transactions_team_idx").on(t.teamId, t.createdAt),
    check("credit_transactions_balance_non_negative", sql`${t.balanceAfterHundredths} >= 0`),
  ],
);

export const creditBalances = pgTable(
  "credit_balances",
  {
    teamId: text("team_id")
      .primaryKey()
      .references(() => organization.id, { onDelete: "cascade" }),
    availableHundredths: bigint("available_hundredths", { mode: "number" }).notNull().default(0),
    reservedHundredths: bigint("reserved_hundredths", { mode: "number" }).notNull().default(0),
    updatedAt: tstz("updated_at").notNull().defaultNow(),
  },
  (t) => [
    check("credit_balances_available_non_negative", sql`${t.availableHundredths} >= 0`),
    check("credit_balances_reserved_non_negative", sql`${t.reservedHundredths} >= 0`),
  ],
);

export const topupProducts = pgTable("topup_products", {
  id: id(),
  credits: integer("credits").notNull(),
  amountMinor: integer("amount_minor").notNull(),
  currency: text("currency").notNull().default("usd"),
  stripePriceId: text("stripe_price_id").unique(),
  expiresAfterDays: integer("expires_after_days").notNull().default(365),
  isActive: boolean("is_active").notNull().default(true),
  ...timestamps(),
});

export const invoices = pgTable(
  "invoices",
  {
    id: id(),
    teamId: text("team_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    stripeInvoiceId: text("stripe_invoice_id").notNull().unique(),
    number: text("number"),
    amountMinor: integer("amount_minor").notNull(),
    currency: text("currency").notNull(),
    status: text("status").notNull(),
    pdfUrl: text("pdf_url"),
    hostedUrl: text("hosted_url"),
    issuedAt: tstz("issued_at").notNull(),
    ...timestamps(),
  },
  (t) => [index("invoices_team_idx").on(t.teamId, t.issuedAt)],
);

export const referrals = pgTable(
  "referrals",
  {
    id: id(),
    referrerTeamId: text("referrer_team_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    referredTeamId: text("referred_team_id")
      .notNull()
      .unique()
      .references(() => organization.id, { onDelete: "cascade" }),
    status: text("status").$type<"pending" | "rewarded">().notNull().default("pending"),
    rewardedAt: tstz("rewarded_at"),
    ...timestamps(),
  },
  (t) => [index("referrals_referrer_idx").on(t.referrerTeamId)],
);
