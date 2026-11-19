ALTER TABLE "survey_responses" ADD COLUMN "comment" text;--> statement-breakpoint
CREATE UNIQUE INDEX "survey_responses_user_survey_idx" ON "survey_responses" USING btree ("user_id","survey");