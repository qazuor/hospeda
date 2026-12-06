ALTER TYPE "public"."permission_enum" ADD VALUE 'integrationClient.view' BEFORE 'directEmail.view';--> statement-breakpoint
ALTER TYPE "public"."permission_enum" ADD VALUE 'integrationClient.manage' BEFORE 'directEmail.view';--> statement-breakpoint
ALTER TABLE "integration_client" ADD COLUMN "fan_out_seq" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "integration_client" ADD CONSTRAINT "integration_client_fan_out_seq_check" CHECK ("integration_client"."fan_out_seq" >= 0);