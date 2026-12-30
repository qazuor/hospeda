CREATE TABLE "agreement_adjustment_request" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version_id" uuid NOT NULL,
	"customer_user_id" uuid NOT NULL,
	"message" text NOT NULL,
	"request_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_agreement_adjustment_message" CHECK (char_length("agreement_adjustment_request"."message") BETWEEN 1 AND 2000 AND "agreement_adjustment_request"."message" = btrim("agreement_adjustment_request"."message"))
);
--> statement-breakpoint
CREATE TABLE "agreement_response_state" (
	"agreement_version_id" uuid PRIMARY KEY NOT NULL,
	"response_expires_at" timestamp with time zone,
	"waiting_for_titles" boolean NOT NULL,
	"ready_at" timestamp with time zone,
	"interested_at" timestamp with time zone,
	"interest_actor_id" uuid,
	"exit_request_id" uuid,
	"exit_requested_at" timestamp with time zone,
	"exit_payer_id" uuid,
	"exit_kind" varchar(16),
	"exit_completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_agreement_response_waiting_clock" CHECK (NOT "agreement_response_state"."waiting_for_titles" OR "agreement_response_state"."response_expires_at" IS NULL),
	CONSTRAINT "ck_agreement_response_interest_pair" CHECK (("agreement_response_state"."interested_at" IS NULL) = ("agreement_response_state"."interest_actor_id" IS NULL)),
	CONSTRAINT "ck_agreement_response_exit_pair" CHECK (("agreement_response_state"."exit_request_id" IS NULL) = ("agreement_response_state"."exit_requested_at" IS NULL) AND ("agreement_response_state"."exit_request_id" IS NULL) = ("agreement_response_state"."exit_kind" IS NULL) AND ("agreement_response_state"."exit_request_id" IS NOT NULL OR ("agreement_response_state"."exit_payer_id" IS NULL AND "agreement_response_state"."exit_completed_at" IS NULL))),
	CONSTRAINT "ck_agreement_response_exit_kind" CHECK ("agreement_response_state"."exit_kind" IN ('CUSTOMER', 'EXPIRY')),
	CONSTRAINT "ck_agreement_response_exit_time" CHECK ("agreement_response_state"."exit_completed_at" >= "agreement_response_state"."exit_requested_at")
);
--> statement-breakpoint
CREATE TABLE "agreement_welcome_seen" (
	"agreement_id" uuid PRIMARY KEY NOT NULL,
	"customer_user_id" uuid NOT NULL,
	"seen_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agreement" DROP CONSTRAINT "ck_agreement_end_reason";--> statement-breakpoint
ALTER TABLE "agreement" ALTER COLUMN "end_reason" SET DATA TYPE varchar(64);--> statement-breakpoint
ALTER TABLE "agreement_adjustment_request" ADD CONSTRAINT "agreement_adjustment_request_version_id_agreement_version_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."agreement_version"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agreement_adjustment_request" ADD CONSTRAINT "agreement_adjustment_request_customer_user_id_users_id_fk" FOREIGN KEY ("customer_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agreement_response_state" ADD CONSTRAINT "agreement_response_state_agreement_version_id_agreement_version_id_fk" FOREIGN KEY ("agreement_version_id") REFERENCES "public"."agreement_version"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agreement_response_state" ADD CONSTRAINT "agreement_response_state_interest_actor_id_users_id_fk" FOREIGN KEY ("interest_actor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agreement_response_state" ADD CONSTRAINT "agreement_response_state_exit_payer_id_subscription_id_fk" FOREIGN KEY ("exit_payer_id") REFERENCES "public"."subscription"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agreement_welcome_seen" ADD CONSTRAINT "agreement_welcome_seen_agreement_id_agreement_id_fk" FOREIGN KEY ("agreement_id") REFERENCES "public"."agreement"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agreement_welcome_seen" ADD CONSTRAINT "agreement_welcome_seen_customer_user_id_users_id_fk" FOREIGN KEY ("customer_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_agreement_adjustment_request_identity" ON "agreement_adjustment_request" USING btree ("version_id","customer_user_id","request_id");--> statement-breakpoint
ALTER TABLE "agreement" ADD CONSTRAINT "ck_agreement_end_reason" CHECK ("agreement"."end_reason" IN ('CUSTOMER_CANCELLED', 'STAFF_CANCELLED', 'ARREARS', 'CHARGEBACK', 'REVOKED', 'PROVIDER_CANCELLED', 'FIRST_CHARGE_DECLINED', 'WITHDRAWN', 'CUSTOMER_CONTINUED_WITHOUT_AGREEMENT', 'OFFER_EXPIRED'));
