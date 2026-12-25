CREATE TABLE "whatsapp_message_pricing" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"wamid_hash" varchar(64) NOT NULL,
	"category" varchar(32),
	"billable" boolean,
	"pricing_type" varchar(32),
	"delivered_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "whatsapp_message_pricing_wamid_hash_unique" UNIQUE("wamid_hash")
);
--> statement-breakpoint
CREATE TABLE "whatsapp_spend_alert" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"month" varchar(7) NOT NULL,
	"threshold_micro_usd" bigint NOT NULL,
	"spend_micro_usd" bigint NOT NULL,
	"unpriced_messages" integer DEFAULT 0 NOT NULL,
	"email_sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "whatsapp_spend_alert_month_threshold_unique" UNIQUE("month","threshold_micro_usd")
);
--> statement-breakpoint
CREATE INDEX "whatsapp_message_pricing_delivered_idx" ON "whatsapp_message_pricing" USING btree ("delivered_at");