ALTER TABLE "scheduled_tasks" ALTER COLUMN "rrule" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "scheduled_tasks" ADD COLUMN "cron_expression" text NOT NULL;--> statement-breakpoint
ALTER TABLE "scheduled_tasks" ADD COLUMN "revision" integer DEFAULT 1 NOT NULL;