CREATE TABLE "whatsapp_link_review_request" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"phone_e164" varchar(20) NOT NULL,
	"status" varchar(16) DEFAULT 'PENDING' NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"requested_inbound_id" uuid,
	"requester_user_id" uuid,
	"target_link_id" uuid,
	"resolved_at" timestamp with time zone,
	"resolved_by" uuid,
	"resolution_reason" text,
	"requester_notified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "whatsapp_link_review_status_check" CHECK ("whatsapp_link_review_request"."status" IN ('PENDING', 'REVOKED', 'REJECTED', 'SUPERSEDED')),
	CONSTRAINT "whatsapp_link_review_resolution_check" CHECK ("whatsapp_link_review_request"."status" NOT IN ('REVOKED', 'REJECTED') OR ("whatsapp_link_review_request"."resolved_at" IS NOT NULL AND "whatsapp_link_review_request"."resolution_reason" IS NOT NULL AND length(btrim("whatsapp_link_review_request"."resolution_reason")) > 0))
);
--> statement-breakpoint
ALTER TABLE "whatsapp_outbound_message" DROP CONSTRAINT "whatsapp_outbound_message_kind_check";--> statement-breakpoint
ALTER TABLE "whatsapp_link" ADD COLUMN "revoked_by" uuid;--> statement-breakpoint
ALTER TABLE "whatsapp_link" ADD COLUMN "revoked_reason" text;--> statement-breakpoint
ALTER TABLE "whatsapp_link" ADD COLUMN "revoked_kind" varchar(8);--> statement-breakpoint
ALTER TABLE "whatsapp_link_review_request" ADD CONSTRAINT "whatsapp_link_review_request_requester_user_id_users_id_fk" FOREIGN KEY ("requester_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_link_review_request" ADD CONSTRAINT "whatsapp_link_review_request_target_link_id_whatsapp_link_id_fk" FOREIGN KEY ("target_link_id") REFERENCES "public"."whatsapp_link"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_link_review_request" ADD CONSTRAINT "whatsapp_link_review_request_resolved_by_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "whatsapp_link_review_pending_phone_unique" ON "whatsapp_link_review_request" USING btree ("phone_e164") WHERE "whatsapp_link_review_request"."status" = 'PENDING';--> statement-breakpoint
CREATE INDEX "whatsapp_link_review_phone_requested_idx" ON "whatsapp_link_review_request" USING btree ("phone_e164","requested_at");--> statement-breakpoint
CREATE INDEX "whatsapp_link_review_status_requested_idx" ON "whatsapp_link_review_request" USING btree ("status","requested_at");--> statement-breakpoint
ALTER TABLE "whatsapp_link" ADD CONSTRAINT "whatsapp_link_revoked_by_users_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "whatsapp_inbound_message_from_phone_received_idx" ON "whatsapp_inbound_message" USING btree ("from_phone","received_at");--> statement-breakpoint
ALTER TABLE "whatsapp_link" ADD CONSTRAINT "whatsapp_link_revoked_kind_check" CHECK ("whatsapp_link"."revoked_kind" IS NULL OR "whatsapp_link"."revoked_kind" IN ('USER', 'ADMIN'));--> statement-breakpoint
ALTER TABLE "whatsapp_outbound_message" ADD CONSTRAINT "whatsapp_outbound_message_kind_check" CHECK ("whatsapp_outbound_message"."kind" IN ('reply', 'confirmation', 'link_confirmed', 'unlinked_notice', 'not_in_plan', 'quota_warning_80', 'quota_cut_off', 'quota_limit_reply', 'expired_action', 'non_text', 'apology', 'link_review_ack', 'link_review_resolved', 'link_review_rejected'));