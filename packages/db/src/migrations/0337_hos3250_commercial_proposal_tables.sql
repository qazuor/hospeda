CREATE TABLE "commercial_proposal_document" (
	"version_id" uuid PRIMARY KEY NOT NULL,
	"pdf" "bytea" NOT NULL,
	"sha256" char(64) NOT NULL,
	"byte_size" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_commercial_proposal_document_byte_size" CHECK ("commercial_proposal_document"."byte_size" = octet_length("commercial_proposal_document"."pdf") AND "commercial_proposal_document"."byte_size" <= 5242880)
);
--> statement-breakpoint
CREATE TABLE "commercial_proposal_version" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"proposal_id" uuid NOT NULL,
	"version_number" integer NOT NULL,
	"status" varchar(16) NOT NULL,
	"locale" varchar(2) NOT NULL,
	"recipient_name" varchar(120) NOT NULL,
	"recipient_email" varchar(254) NOT NULL,
	"recipient_company" varchar(160),
	"content" jsonb NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency" varchar(3) DEFAULT 'ARS' NOT NULL,
	"cycle" varchar(16) NOT NULL,
	"payment_method" varchar(16) NOT NULL,
	"validity_days" integer NOT NULL,
	"conditions_text" text NOT NULL,
	"valid_until" date,
	"issued_at" timestamp with time zone,
	"issued_by" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "commercial_proposal_version_number_unique" UNIQUE("proposal_id","version_number"),
	CONSTRAINT "ck_commercial_proposal_version_number" CHECK ("commercial_proposal_version"."version_number" > 0),
	CONSTRAINT "ck_commercial_proposal_version_status" CHECK ("commercial_proposal_version"."status" IN ('DRAFT', 'ISSUED')),
	CONSTRAINT "ck_commercial_proposal_version_amount" CHECK ("commercial_proposal_version"."amount_minor" > 0),
	CONSTRAINT "ck_commercial_proposal_version_currency" CHECK ("commercial_proposal_version"."currency" = 'ARS'),
	CONSTRAINT "ck_commercial_proposal_version_validity_days" CHECK ("commercial_proposal_version"."validity_days" BETWEEN 1 AND 365),
	CONSTRAINT "ck_commercial_proposal_version_issued_complete" CHECK (("commercial_proposal_version"."status" = 'ISSUED' AND "commercial_proposal_version"."valid_until" IS NOT NULL AND "commercial_proposal_version"."issued_at" IS NOT NULL AND "commercial_proposal_version"."issued_by" IS NOT NULL) OR ("commercial_proposal_version"."status" <> 'ISSUED' AND "commercial_proposal_version"."valid_until" IS NULL AND "commercial_proposal_version"."issued_at" IS NULL AND "commercial_proposal_version"."issued_by" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "commercial_proposal" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" integer GENERATED ALWAYS AS IDENTITY (sequence name "commercial_proposal_number_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"linked_user_id" uuid,
	"outcome" varchar(16),
	"outcome_version_id" uuid,
	"outcome_note" varchar(500),
	"outcome_at" timestamp with time zone,
	"outcome_by" uuid,
	"last_activity_at" timestamp with time zone NOT NULL,
	"erased_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "commercial_proposal_number_unique" UNIQUE("number"),
	CONSTRAINT "ck_commercial_proposal_outcome" CHECK ("commercial_proposal"."outcome" IS NULL OR "commercial_proposal"."outcome" IN ('ACCEPTED', 'REJECTED')),
	CONSTRAINT "ck_commercial_proposal_outcome_complete" CHECK (("commercial_proposal"."outcome" IS NULL AND "commercial_proposal"."outcome_version_id" IS NULL AND "commercial_proposal"."outcome_at" IS NULL AND "commercial_proposal"."outcome_by" IS NULL AND "commercial_proposal"."outcome_note" IS NULL) OR ("commercial_proposal"."outcome" IS NOT NULL AND "commercial_proposal"."outcome_version_id" IS NOT NULL AND "commercial_proposal"."outcome_at" IS NOT NULL AND "commercial_proposal"."outcome_by" IS NOT NULL)),
	CONSTRAINT "ck_commercial_proposal_erased" CHECK ("commercial_proposal"."erased_at" IS NULL OR ("commercial_proposal"."linked_user_id" IS NULL AND "commercial_proposal"."outcome_note" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "direct_email_message" ADD COLUMN "commercial_proposal_version_id" uuid;--> statement-breakpoint
ALTER TABLE "commercial_proposal_document" ADD CONSTRAINT "commercial_proposal_document_version_id_commercial_proposal_version_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."commercial_proposal_version"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commercial_proposal_version" ADD CONSTRAINT "commercial_proposal_version_proposal_id_commercial_proposal_id_fk" FOREIGN KEY ("proposal_id") REFERENCES "public"."commercial_proposal"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commercial_proposal_version" ADD CONSTRAINT "commercial_proposal_version_issued_by_users_id_fk" FOREIGN KEY ("issued_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commercial_proposal_version" ADD CONSTRAINT "commercial_proposal_version_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commercial_proposal" ADD CONSTRAINT "commercial_proposal_linked_user_id_users_id_fk" FOREIGN KEY ("linked_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commercial_proposal" ADD CONSTRAINT "commercial_proposal_outcome_version_id_commercial_proposal_version_id_fk" FOREIGN KEY ("outcome_version_id") REFERENCES "public"."commercial_proposal_version"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commercial_proposal" ADD CONSTRAINT "commercial_proposal_outcome_by_users_id_fk" FOREIGN KEY ("outcome_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commercial_proposal" ADD CONSTRAINT "commercial_proposal_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "commercial_proposal_version_one_draft_uidx" ON "commercial_proposal_version" USING btree ("proposal_id") WHERE "commercial_proposal_version"."status" = 'DRAFT';--> statement-breakpoint
CREATE INDEX "commercial_proposal_version_recipient_email_idx" ON "commercial_proposal_version" USING btree ("recipient_email");--> statement-breakpoint
CREATE INDEX "commercial_proposal_last_activity_idx" ON "commercial_proposal" USING btree ("last_activity_at") WHERE "commercial_proposal"."erased_at" IS NULL;--> statement-breakpoint
ALTER TABLE "direct_email_message" ADD CONSTRAINT "direct_email_message_commercial_proposal_version_id_commercial_proposal_version_id_fk" FOREIGN KEY ("commercial_proposal_version_id") REFERENCES "public"."commercial_proposal_version"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "direct_email_message_proposal_version_idx" ON "direct_email_message" USING btree ("commercial_proposal_version_id");