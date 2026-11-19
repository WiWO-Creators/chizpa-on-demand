ALTER TABLE "ad_accounts" ADD COLUMN "minimum_daily_budget" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "ad_campaigns" ADD COLUMN "daily_budget" integer;--> statement-breakpoint
ALTER TABLE "ad_campaigns" ADD COLUMN "ad_set_external_id" text;--> statement-breakpoint
ALTER TABLE "ad_campaigns" ADD COLUMN "ad_external_ids" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "ad_drafts" ADD COLUMN "campaign_id" uuid;--> statement-breakpoint
ALTER TABLE "ad_drafts" ADD CONSTRAINT "ad_drafts_campaign_id_ad_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."ad_campaigns"("id") ON DELETE set null ON UPDATE no action;