ALTER TABLE "subscriptions" ADD COLUMN "pending_schedule_id" text;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "paid_period_start" timestamp with time zone;--> statement-breakpoint
UPDATE "subscriptions" SET "paid_period_start" = "current_period_start" WHERE "paid_period_start" IS NULL AND "status" IN ('active', 'past_due');
