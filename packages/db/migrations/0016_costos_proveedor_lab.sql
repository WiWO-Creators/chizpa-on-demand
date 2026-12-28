CREATE TABLE IF NOT EXISTS "provider_costs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"reservation_id" uuid,
	"team_id" text NOT NULL,
	"brand_id" uuid,
	"asset_id" uuid,
	"operation" text NOT NULL,
	"provider" text NOT NULL,
	"model" text,
	"units" integer DEFAULT 1 NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"cost_micros" bigint NOT NULL,
	"credits_hundredths" bigint DEFAULT 0 NOT NULL,
	"outcome" text DEFAULT 'succeeded' NOT NULL,
	"external_job_id" text,
	"external_cost_milli" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "provider_costs_outcome_check" CHECK ("provider_costs"."outcome" in ('succeeded', 'failed'))
);
--> statement-breakpoint
ALTER TABLE "provider_costs" ADD COLUMN IF NOT EXISTS "external_job_id" text;--> statement-breakpoint
ALTER TABLE "provider_costs" ADD COLUMN IF NOT EXISTS "external_cost_milli" bigint;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "provider_costs_external_job_idx" ON "provider_costs" USING btree ("external_job_id") WHERE "provider_costs"."external_job_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "provider_costs_reservation_idx" ON "provider_costs" USING btree ("reservation_id") WHERE "provider_costs"."outcome" = 'succeeded';--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "provider_costs_asset_operation_idx" ON "provider_costs" USING btree ("asset_id","operation") WHERE "provider_costs"."reservation_id" is null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "provider_costs_team_created_idx" ON "provider_costs" USING btree ("team_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "provider_costs_created_idx" ON "provider_costs" USING btree ("created_at");
