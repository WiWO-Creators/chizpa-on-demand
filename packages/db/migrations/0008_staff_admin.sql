ALTER TABLE "impersonation_log" ADD COLUMN "session_id" text;--> statement-breakpoint
ALTER TABLE "organization" ADD COLUMN "max_brands_override" integer;--> statement-breakpoint
ALTER TABLE "organization" ADD COLUMN "max_members_override" integer;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "role" text DEFAULT 'user' NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "banned" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "ban_reason" text;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "ban_expires" timestamp with time zone;