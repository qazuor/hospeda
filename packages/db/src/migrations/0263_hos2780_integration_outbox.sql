CREATE SEQUENCE "public"."integration_event_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE TABLE "integration_client" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" varchar(64) NOT NULL,
	"name" varchar(120) NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"webhook_url" text,
	"event_types" varchar(64)[] DEFAULT ARRAY[]::varchar[] NOT NULL,
	"scopes" varchar(32)[] DEFAULT ARRAY[]::varchar[] NOT NULL,
	"api_key_hash" varchar(64) NOT NULL,
	"previous_api_key_hash" varchar(64),
	"previous_api_key_expires_at" timestamp with time zone,
	"signing_secret_enc" jsonb NOT NULL,
	"previous_signing_secret_enc" jsonb,
	"previous_signing_secret_expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "integration_client_slug_unique" UNIQUE("slug"),
	CONSTRAINT "integration_client_api_key_hash_unique" UNIQUE("api_key_hash"),
	CONSTRAINT "integration_client_event_types_check" CHECK ("integration_client"."event_types" <@ ARRAY['user.created', 'user.updated', 'listing.created', 'listing.updated', 'listing.status_changed', 'trial.started', 'trial.extended', 'trial.ended', 'subscription.created', 'subscription.status_changed', 'subscription.plan_changed', 'payment.credited', 'payment.released', 'payment.refunded', 'payment.chargeback_reversed', 'account.closed', 'catalog.changed']::varchar[]),
	CONSTRAINT "integration_client_scopes_check" CHECK ("integration_client"."scopes" <@ ARRAY['events:read', 'catalog:read']::varchar[]),
	CONSTRAINT "integration_client_previous_key_pair_check" CHECK (("integration_client"."previous_api_key_hash" IS NULL) = ("integration_client"."previous_api_key_expires_at" IS NULL)),
	CONSTRAINT "integration_client_previous_secret_pair_check" CHECK (("integration_client"."previous_signing_secret_enc" IS NULL) = ("integration_client"."previous_signing_secret_expires_at" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "integration_delivery" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"status" varchar(16) DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"first_attempt_at" timestamp with time zone,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"locked_until" timestamp with time zone,
	"last_http_status" smallint,
	"last_error" varchar(200),
	"delivered_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "integration_delivery_client_event_unique" UNIQUE("client_id","event_id"),
	CONSTRAINT "integration_delivery_status_check" CHECK ("integration_delivery"."status" IN ('pending', 'delivered', 'failed', 'dead')),
	CONSTRAINT "integration_delivery_attempts_check" CHECK ("integration_delivery"."attempts" >= 0)
);
--> statement-breakpoint
CREATE TABLE "integration_event" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seq" bigint NOT NULL,
	"type" varchar(64) NOT NULL,
	"version" smallint DEFAULT 1 NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"subject_user_id" uuid,
	"subject_vertical" varchar(16),
	"natural_key" text NOT NULL,
	"data" jsonb NOT NULL,
	"historical" boolean DEFAULT false NOT NULL,
	"quarantined_at" timestamp with time zone,
	"quarantine_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "integration_event_seq_unique" UNIQUE("seq"),
	CONSTRAINT "integration_event_natural_key_unique" UNIQUE("natural_key"),
	CONSTRAINT "integration_event_type_check" CHECK ("integration_event"."type" IN ('user.created', 'user.updated', 'listing.created', 'listing.updated', 'listing.status_changed', 'trial.started', 'trial.extended', 'trial.ended', 'subscription.created', 'subscription.status_changed', 'subscription.plan_changed', 'payment.credited', 'payment.released', 'payment.refunded', 'payment.chargeback_reversed', 'account.closed', 'catalog.changed')),
	CONSTRAINT "integration_event_data_object_check" CHECK (jsonb_typeof("integration_event"."data") = 'object'),
	CONSTRAINT "integration_event_quarantine_pair_check" CHECK (("integration_event"."quarantined_at" IS NULL) = ("integration_event"."quarantine_reason" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "integration_fact" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "integration_fact_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"txid" "xid8" DEFAULT pg_current_xact_id() NOT NULL,
	"table_name" varchar(63) NOT NULL,
	"op" varchar(6) NOT NULL,
	"row_id" text NOT NULL,
	"old" jsonb,
	"new" jsonb NOT NULL,
	"captured_at" timestamp with time zone DEFAULT now() NOT NULL,
	"failed_at" timestamp with time zone,
	"failure_reason" varchar(200),
	CONSTRAINT "integration_fact_failure_pair_check" CHECK (("integration_fact"."failed_at" IS NULL) = ("integration_fact"."failure_reason" IS NULL)),
	CONSTRAINT "integration_fact_op_check" CHECK ("integration_fact"."op" IN ('INSERT', 'UPDATE'))
);
--> statement-breakpoint
ALTER TABLE "integration_delivery" ADD CONSTRAINT "integration_delivery_client_id_integration_client_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."integration_client"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_delivery" ADD CONSTRAINT "integration_delivery_event_id_integration_event_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."integration_event"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "integration_client_previous_api_key_hash_idx" ON "integration_client" USING btree ("previous_api_key_hash");--> statement-breakpoint
CREATE INDEX "integration_delivery_event_idx" ON "integration_delivery" USING btree ("event_id");--> statement-breakpoint
CREATE INDEX "integration_delivery_due_idx" ON "integration_delivery" USING btree ("next_attempt_at") WHERE "integration_delivery"."status" IN ('pending', 'failed');--> statement-breakpoint
CREATE INDEX "integration_event_type_seq_idx" ON "integration_event" USING btree ("type","seq");--> statement-breakpoint
CREATE INDEX "integration_event_subject_user_idx" ON "integration_event" USING btree ("subject_user_id");--> statement-breakpoint
CREATE INDEX "integration_fact_txid_id_idx" ON "integration_fact" USING btree ("txid","id") WHERE "integration_fact"."failed_at" IS NULL;