ALTER TABLE "seo_plans" ADD COLUMN "auto_ideas" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "seo_plans" ADD COLUMN "auto_write" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "seo_plans" ADD COLUMN "auto_approve" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "seo_plans" ADD COLUMN "automations_by" text;--> statement-breakpoint
ALTER TABLE "seo_plans" ADD COLUMN "ideas_run_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "seo_plans" ADD CONSTRAINT "seo_plans_automations_by_user_id_fk" FOREIGN KEY ("automations_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;