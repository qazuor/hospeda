ALTER TYPE "public"."permission_enum" ADD VALUE 'account.actAs' BEFORE 'user.restore';--> statement-breakpoint
ALTER TYPE "public"."permission_enum" ADD VALUE 'account.actAs.create' BEFORE 'user.restore';--> statement-breakpoint
ALTER TYPE "public"."permission_enum" ADD VALUE 'account.actAs.manage' BEFORE 'user.restore';--> statement-breakpoint
CREATE TABLE "account_access_grant" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"grantee_user_id" uuid NOT NULL,
	"subject_user_id" uuid,
	"requested_email" text NOT NULL,
	"origin" varchar(16) NOT NULL,
	"status" varchar(16) NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_by_id" uuid,
	"decided_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"revoked_by_id" uuid,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "account_access_grant_origin_check" CHECK ("account_access_grant"."origin" IN ('REQUESTED', 'ASSIGNED', 'CREATED')),
	CONSTRAINT "account_access_grant_status_check" CHECK ("account_access_grant"."status" IN ('PENDING', 'APPROVED', 'REJECTED', 'REVOKED')),
	CONSTRAINT "account_access_grant_approved_subject_check" CHECK ("account_access_grant"."status" <> 'APPROVED' OR "account_access_grant"."subject_user_id" IS NOT NULL),
	CONSTRAINT "account_access_grant_not_self_check" CHECK ("account_access_grant"."subject_user_id" IS NULL OR "account_access_grant"."subject_user_id" <> "account_access_grant"."grantee_user_id")
);
--> statement-breakpoint
CREATE TABLE "account_access_session" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" text NOT NULL,
	"operator_session_id" text NOT NULL,
	"actor_user_id" uuid NOT NULL,
	"subject_user_id" uuid NOT NULL,
	"grant_id" uuid,
	"reason" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"end_reason" varchar(16),
	CONSTRAINT "account_access_session_end_reason_check" CHECK ("account_access_session"."end_reason" IS NULL OR "account_access_session"."end_reason" IN ('EXIT', 'EXPIRED', 'REVOKED')),
	CONSTRAINT "account_access_session_ended_check" CHECK (("account_access_session"."ended_at" IS NULL) = ("account_access_session"."end_reason" IS NULL)),
	CONSTRAINT "account_access_session_not_self_check" CHECK ("account_access_session"."actor_user_id" <> "account_access_session"."subject_user_id")
);
--> statement-breakpoint
CREATE TABLE "account_claim_invite" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"email" text NOT NULL,
	"token_digest" text NOT NULL,
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "account_claim_listing" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"vertical" varchar(32) NOT NULL,
	"listing_id" uuid NOT NULL,
	"preview_token_digest" text NOT NULL,
	"prepared_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_at" timestamp with time zone,
	"failure_reason" text,
	CONSTRAINT "account_claim_listing_vertical_check" CHECK ("account_claim_listing"."vertical" IN ('accommodation', 'venue', 'experience'))
);
--> statement-breakpoint
ALTER TABLE "domain_event" DROP CONSTRAINT "domain_event_actor_type_check";--> statement-breakpoint
ALTER TABLE "domain_event" DROP CONSTRAINT "domain_event_person_actor_check";--> statement-breakpoint
ALTER TABLE "audit_log_entries" ADD COLUMN "subject_id" uuid;--> statement-breakpoint
ALTER TABLE "audit_log_entries" ADD COLUMN "access_session_id" uuid;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "provisioned_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "provisioned_by_id" uuid;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "claimed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "account_access_grant" ADD CONSTRAINT "account_access_grant_grantee_user_id_users_id_fk" FOREIGN KEY ("grantee_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_access_grant" ADD CONSTRAINT "account_access_grant_subject_user_id_users_id_fk" FOREIGN KEY ("subject_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_access_grant" ADD CONSTRAINT "account_access_grant_decided_by_id_users_id_fk" FOREIGN KEY ("decided_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_access_grant" ADD CONSTRAINT "account_access_grant_revoked_by_id_users_id_fk" FOREIGN KEY ("revoked_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_access_session" ADD CONSTRAINT "account_access_session_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_access_session" ADD CONSTRAINT "account_access_session_subject_user_id_users_id_fk" FOREIGN KEY ("subject_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_access_session" ADD CONSTRAINT "account_access_session_grant_id_account_access_grant_id_fk" FOREIGN KEY ("grant_id") REFERENCES "public"."account_access_grant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_claim_invite" ADD CONSTRAINT "account_claim_invite_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_claim_invite" ADD CONSTRAINT "account_claim_invite_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_claim_listing" ADD CONSTRAINT "account_claim_listing_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_claim_listing" ADD CONSTRAINT "account_claim_listing_prepared_by_id_users_id_fk" FOREIGN KEY ("prepared_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "account_access_grant_pending_uidx" ON "account_access_grant" USING btree ("grantee_user_id","requested_email") WHERE "account_access_grant"."status" = 'PENDING';--> statement-breakpoint
CREATE UNIQUE INDEX "account_access_grant_live_uidx" ON "account_access_grant" USING btree ("grantee_user_id","subject_user_id") WHERE "account_access_grant"."status" = 'APPROVED';--> statement-breakpoint
CREATE INDEX "account_access_grant_subject_idx" ON "account_access_grant" USING btree ("subject_user_id");--> statement-breakpoint
CREATE INDEX "account_access_grant_status_idx" ON "account_access_grant" USING btree ("status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "account_access_session_session_uidx" ON "account_access_session" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "account_access_session_subject_idx" ON "account_access_session" USING btree ("subject_user_id","started_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "account_access_session_actor_idx" ON "account_access_session" USING btree ("actor_user_id","started_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "account_access_session_grant_idx" ON "account_access_session" USING btree ("grant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "account_claim_invite_token_digest_uidx" ON "account_claim_invite" USING btree ("token_digest");--> statement-breakpoint
CREATE UNIQUE INDEX "account_claim_invite_live_uidx" ON "account_claim_invite" USING btree ("user_id") WHERE "account_claim_invite"."consumed_at" IS NULL AND "account_claim_invite"."cancelled_at" IS NULL;--> statement-breakpoint
CREATE INDEX "account_claim_invite_user_idx" ON "account_claim_invite" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "account_claim_listing_listing_uidx" ON "account_claim_listing" USING btree ("vertical","listing_id");--> statement-breakpoint
CREATE UNIQUE INDEX "account_claim_listing_preview_uidx" ON "account_claim_listing" USING btree ("preview_token_digest");--> statement-breakpoint
CREATE INDEX "account_claim_listing_user_idx" ON "account_claim_listing" USING btree ("user_id");--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_provisioned_by_id_users_id_fk" FOREIGN KEY ("provisioned_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "auditLogEntries_subject_logged_idx" ON "audit_log_entries" USING btree ("subject_id","logged_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "auditLogEntries_access_session_idx" ON "audit_log_entries" USING btree ("access_session_id");--> statement-breakpoint
ALTER TABLE "domain_event" ADD CONSTRAINT "domain_event_actor_type_check" CHECK ("domain_event"."actor_type" IN ('owner', 'admin', 'job', 'provider', 'delegate'));--> statement-breakpoint
ALTER TABLE "domain_event" ADD CONSTRAINT "domain_event_person_actor_check" CHECK ("domain_event"."actor_type" NOT IN ('owner', 'admin', 'delegate') OR "domain_event"."actor_id" IS NOT NULL);