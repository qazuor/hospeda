ALTER TABLE "audit_log_entries" ADD COLUMN "entity" varchar(80);--> statement-breakpoint
ALTER TABLE "audit_log_entries" ADD COLUMN "action" varchar(80);--> statement-breakpoint
ALTER TABLE "audit_log_entries" ADD COLUMN "changed_fields" text[];--> statement-breakpoint
ALTER TABLE "audit_log_entries" ADD COLUMN "intent_id" uuid;--> statement-breakpoint
ALTER TABLE "notification_log" ADD COLUMN "recipient_fingerprint" varchar(64);--> statement-breakpoint
CREATE INDEX "auditLogEntries_target_logged_idx" ON "audit_log_entries" USING btree ("target_id","logged_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "auditLogEntries_entity_action_logged_idx" ON "audit_log_entries" USING btree ("entity","action","logged_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "auditLogEntries_intent_uniq" ON "audit_log_entries" USING btree ("intent_id") WHERE "audit_log_entries"."intent_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "notificationLog_recipientFingerprint_idx" ON "notification_log" USING btree ("recipient_fingerprint");