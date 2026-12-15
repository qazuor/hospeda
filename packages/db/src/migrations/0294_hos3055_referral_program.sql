CREATE TABLE "referral_code" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"code" varchar(16) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_referral_code_user_id" UNIQUE("user_id"),
	CONSTRAINT "uq_referral_code_code" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "referral_program" (
	"id" smallint PRIMARY KEY NOT NULL,
	"reward_months" integer NOT NULL,
	"hold_days" integer NOT NULL,
	"annual_cap_months" integer NOT NULL,
	"cookie_days" integer NOT NULL,
	"enabled" boolean NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "ck_referral_program_single_row" CHECK ("referral_program"."id" = 1),
	CONSTRAINT "ck_referral_program_reward_months" CHECK ("referral_program"."reward_months" > 0),
	CONSTRAINT "ck_referral_program_hold_days" CHECK ("referral_program"."hold_days" >= 0),
	CONSTRAINT "ck_referral_program_annual_cap_months" CHECK ("referral_program"."annual_cap_months" > 0),
	CONSTRAINT "ck_referral_program_cookie_days" CHECK ("referral_program"."cookie_days" > 0)
);
--> statement-breakpoint
CREATE TABLE "referral_reward" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"referral_id" uuid NOT NULL,
	"referrer_user_id" uuid NOT NULL,
	"kind" varchar(24) NOT NULL,
	"status" varchar(24) NOT NULL,
	"months" integer NOT NULL,
	"courtesy_grant_id" uuid,
	"trial_id" uuid,
	"last_attempt_at" timestamp with time zone,
	"last_refusal_reason" text,
	"applied_at" timestamp with time zone,
	"voided_at" timestamp with time zone,
	"voided_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_referral_reward_referral_id" UNIQUE("referral_id"),
	CONSTRAINT "ck_referral_reward_kind" CHECK ("referral_reward"."kind" IN ('COURTESY_MONTH', 'TRIAL_EXTENSION', 'BANKED_MONTH')),
	CONSTRAINT "ck_referral_reward_status" CHECK ("referral_reward"."status" IN ('PENDING_APPLICATION', 'APPLIED', 'VOIDED', 'OVER_CAP')),
	CONSTRAINT "ck_referral_reward_months" CHECK ("referral_reward"."months" > 0),
	CONSTRAINT "ck_referral_reward_voided_together" CHECK (("referral_reward"."status" = 'VOIDED') = ("referral_reward"."voided_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "referral" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"referrer_user_id" uuid NOT NULL,
	"referee_user_id" uuid NOT NULL,
	"code" varchar(16) NOT NULL,
	"status" varchar(16) NOT NULL,
	"first_charge_payment_id" uuid,
	"first_charge_at" timestamp with time zone,
	"qualified_at" timestamp with time zone,
	"rewarded_at" timestamp with time zone,
	"voided_at" timestamp with time zone,
	"voided_reason" varchar(24),
	"voided_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_referral_referee_user_id" UNIQUE("referee_user_id"),
	CONSTRAINT "uq_referral_id_referrer_user_id" UNIQUE("id","referrer_user_id"),
	CONSTRAINT "ck_referral_not_self" CHECK ("referral"."referrer_user_id" <> "referral"."referee_user_id"),
	CONSTRAINT "ck_referral_status" CHECK ("referral"."status" IN ('SIGNED_UP', 'QUALIFYING', 'QUALIFIED', 'REWARDED', 'VOIDED')),
	CONSTRAINT "ck_referral_voided_reason" CHECK ("referral"."voided_reason" IS NULL OR "referral"."voided_reason" IN ('SELF', 'PRIOR_SUBSCRIBER', 'REFUNDED', 'CHARGEBACK', 'ADMIN')),
	CONSTRAINT "ck_referral_voided_together" CHECK (("referral"."status" = 'VOIDED') = ("referral"."voided_at" IS NOT NULL) AND ("referral"."voided_at" IS NULL) = ("referral"."voided_reason" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "referral_code" ADD CONSTRAINT "referral_code_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral_program" ADD CONSTRAINT "referral_program_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral_reward" ADD CONSTRAINT "referral_reward_referrer_user_id_users_id_fk" FOREIGN KEY ("referrer_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral_reward" ADD CONSTRAINT "referral_reward_courtesy_grant_id_courtesy_grant_id_fk" FOREIGN KEY ("courtesy_grant_id") REFERENCES "public"."courtesy_grant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral_reward" ADD CONSTRAINT "referral_reward_trial_id_trial_id_fk" FOREIGN KEY ("trial_id") REFERENCES "public"."trial"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral_reward" ADD CONSTRAINT "referral_reward_voided_by_users_id_fk" FOREIGN KEY ("voided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral_reward" ADD CONSTRAINT "fk_referral_reward_referral_referrer" FOREIGN KEY ("referral_id","referrer_user_id") REFERENCES "public"."referral"("id","referrer_user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral" ADD CONSTRAINT "referral_referrer_user_id_users_id_fk" FOREIGN KEY ("referrer_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral" ADD CONSTRAINT "referral_referee_user_id_users_id_fk" FOREIGN KEY ("referee_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral" ADD CONSTRAINT "referral_first_charge_payment_id_payment_id_fk" FOREIGN KEY ("first_charge_payment_id") REFERENCES "public"."payment"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral" ADD CONSTRAINT "referral_voided_by_users_id_fk" FOREIGN KEY ("voided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_referral_reward_referrer_created" ON "referral_reward" USING btree ("referrer_user_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_referral_reward_status" ON "referral_reward" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "idx_referral_first_charge_payment_id" ON "referral" USING btree ("first_charge_payment_id") WHERE "referral"."first_charge_payment_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_referral_referrer_user_id" ON "referral" USING btree ("referrer_user_id");--> statement-breakpoint
CREATE INDEX "idx_referral_status" ON "referral" USING btree ("status");