CREATE TABLE "whatsapp_inbound_message" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"wamid" varchar(255) NOT NULL,
	"from_phone" varchar(32) NOT NULL,
	"user_id" uuid,
	"type" varchar(16) NOT NULL,
	"body" text,
	"button_payload" varchar(255),
	"status" varchar(16) DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"lease_until" timestamp with time zone,
	"received_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "whatsapp_inbound_message_wamid_unique" UNIQUE("wamid"),
	CONSTRAINT "whatsapp_inbound_message_status_check" CHECK ("whatsapp_inbound_message"."status" IN ('pending', 'processing', 'done', 'failed', 'ignored')),
	CONSTRAINT "whatsapp_inbound_message_type_check" CHECK ("whatsapp_inbound_message"."type" IN ('text', 'interactive', 'other')),
	CONSTRAINT "whatsapp_inbound_message_attempts_check" CHECK ("whatsapp_inbound_message"."attempts" >= 0)
);
--> statement-breakpoint
CREATE TABLE "whatsapp_link" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"phone_e164" varchar(20) NOT NULL,
	"linked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "whatsapp_link_code" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"code_hash" varchar(64) NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "whatsapp_link_code_code_hash_unique" UNIQUE("code_hash")
);
--> statement-breakpoint
CREATE TABLE "whatsapp_outbound_message" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"wamid" varchar(255),
	"user_id" uuid,
	"to_phone" varchar(32) NOT NULL,
	"kind" varchar(24) NOT NULL,
	"category" varchar(16) DEFAULT 'service' NOT NULL,
	"status" varchar(16) DEFAULT 'queued' NOT NULL,
	"inbound_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "whatsapp_outbound_message_wamid_unique" UNIQUE("wamid"),
	CONSTRAINT "whatsapp_outbound_message_kind_check" CHECK ("whatsapp_outbound_message"."kind" IN ('reply', 'confirmation', 'link_confirmed', 'unlinked_notice', 'not_in_plan', 'quota_warning_80', 'quota_cut_off', 'expired_action', 'non_text', 'apology')),
	CONSTRAINT "whatsapp_outbound_message_status_check" CHECK ("whatsapp_outbound_message"."status" IN ('queued', 'sent', 'delivered', 'read', 'failed')),
	CONSTRAINT "whatsapp_outbound_message_category_check" CHECK ("whatsapp_outbound_message"."category" = 'service')
);
--> statement-breakpoint
CREATE TABLE "whatsapp_pending_action" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"tool_name" varchar(100) NOT NULL,
	"input" jsonb NOT NULL,
	"preview_text" text NOT NULL,
	"confirmation_token" varchar(255),
	"expires_at" timestamp with time zone NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolution" varchar(16),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "whatsapp_pending_action_resolution_check" CHECK ("whatsapp_pending_action"."resolution" IS NULL OR "whatsapp_pending_action"."resolution" IN ('sent', 'cancelled', 'failed'))
);
--> statement-breakpoint
ALTER TABLE "ai_messages" ADD COLUMN "tool_calls" jsonb;--> statement-breakpoint
ALTER TABLE "ai_messages" ADD COLUMN "channel" varchar(20);--> statement-breakpoint
ALTER TABLE "whatsapp_inbound_message" ADD CONSTRAINT "whatsapp_inbound_message_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_link" ADD CONSTRAINT "whatsapp_link_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_link_code" ADD CONSTRAINT "whatsapp_link_code_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_outbound_message" ADD CONSTRAINT "whatsapp_outbound_message_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_outbound_message" ADD CONSTRAINT "whatsapp_outbound_message_inbound_id_whatsapp_inbound_message_id_fk" FOREIGN KEY ("inbound_id") REFERENCES "public"."whatsapp_inbound_message"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_pending_action" ADD CONSTRAINT "whatsapp_pending_action_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "whatsapp_inbound_message_status_lease_idx" ON "whatsapp_inbound_message" USING btree ("status","lease_until");--> statement-breakpoint
CREATE INDEX "whatsapp_inbound_message_created_at_idx" ON "whatsapp_inbound_message" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "whatsapp_inbound_message_user_idx" ON "whatsapp_inbound_message" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "whatsapp_link_active_user_unique" ON "whatsapp_link" USING btree ("user_id") WHERE "whatsapp_link"."revoked_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "whatsapp_link_active_phone_unique" ON "whatsapp_link" USING btree ("phone_e164") WHERE "whatsapp_link"."revoked_at" IS NULL;--> statement-breakpoint
CREATE INDEX "whatsapp_link_code_user_idx" ON "whatsapp_link_code" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "whatsapp_outbound_message_user_kind_created_idx" ON "whatsapp_outbound_message" USING btree ("user_id","kind","created_at");--> statement-breakpoint
CREATE INDEX "whatsapp_outbound_message_inbound_idx" ON "whatsapp_outbound_message" USING btree ("inbound_id");--> statement-breakpoint
CREATE INDEX "whatsapp_pending_action_user_idx" ON "whatsapp_pending_action" USING btree ("user_id","created_at");