CREATE TABLE "mail_delivery_event" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" varchar(20) NOT NULL,
	"provider_message_id" varchar(512) NOT NULL,
	"recipient" varchar(255) NOT NULL,
	"event" varchar(20) NOT NULL,
	"reason_code" varchar(30),
	"occurred_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mail_delivery_event_event_check" CHECK ("mail_delivery_event"."event" IN ('delivered', 'deferred', 'soft_bounce', 'hard_bounce', 'blocked', 'invalid_email', 'spam', 'error')),
	CONSTRAINT "mail_delivery_event_reason_code_check" CHECK ("mail_delivery_event"."reason_code" IN ('mailbox_full', 'mailbox_not_found', 'rejected_as_spam', 'domain_problem', 'temporary', 'unknown'))
);
--> statement-breakpoint
ALTER TABLE "email_outbox" ADD COLUMN "resent_from_id" uuid;--> statement-breakpoint
CREATE UNIQUE INDEX "mail_delivery_event_notice_uidx" ON "mail_delivery_event" USING btree ("provider","provider_message_id","recipient","event","occurred_at");--> statement-breakpoint
CREATE INDEX "mail_delivery_event_message_idx" ON "mail_delivery_event" USING btree ("provider_message_id");--> statement-breakpoint
CREATE INDEX "mail_delivery_event_received_at_idx" ON "mail_delivery_event" USING btree ("received_at");--> statement-breakpoint
ALTER TABLE "email_outbox" ADD CONSTRAINT "email_outbox_resent_from_id_email_outbox_id_fk" FOREIGN KEY ("resent_from_id") REFERENCES "public"."email_outbox"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "email_outbox_recipient_email_lower_idx" ON "email_outbox" USING btree (lower("recipient_email"));--> statement-breakpoint
CREATE INDEX "email_outbox_provider_message_id_idx" ON "email_outbox" USING btree ("provider_message_id");--> statement-breakpoint
CREATE INDEX "notificationLog_recipientLower_idx" ON "notification_log" USING btree (lower("recipient"));--> statement-breakpoint
CREATE INDEX "notificationLog_messageId_idx" ON "notification_log" USING btree (("metadata"->>'messageId'));--> statement-breakpoint
CREATE INDEX "notificationLog_outboxId_idx" ON "notification_log" USING btree (("metadata"->>'outboxId'));