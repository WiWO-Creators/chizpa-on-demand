DROP INDEX "stripe_events_type_object_unique";--> statement-breakpoint
CREATE INDEX "stripe_events_object_idx" ON "stripe_events" USING btree ("object_id");