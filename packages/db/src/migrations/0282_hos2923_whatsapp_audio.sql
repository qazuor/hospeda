ALTER TABLE "whatsapp_inbound_message" DROP CONSTRAINT "whatsapp_inbound_message_type_check";--> statement-breakpoint
ALTER TABLE "ai_usage" ADD COLUMN "audio_seconds" integer;--> statement-breakpoint
ALTER TABLE "whatsapp_inbound_message" ADD COLUMN "media_id" varchar(255);--> statement-breakpoint
ALTER TABLE "whatsapp_inbound_message" ADD CONSTRAINT "whatsapp_inbound_message_type_check" CHECK ("whatsapp_inbound_message"."type" IN ('text', 'interactive', 'audio', 'other'));