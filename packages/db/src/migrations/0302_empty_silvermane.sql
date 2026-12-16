CREATE TABLE "referral_referee_redemption" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"referral_id" uuid NOT NULL,
	"promo_redemption_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_referral_referee_redemption_user_id" UNIQUE("user_id"),
	CONSTRAINT "uq_referral_referee_redemption_referral_id" UNIQUE("referral_id"),
	CONSTRAINT "uq_referral_referee_redemption_promo_redemption_id" UNIQUE("promo_redemption_id")
);
--> statement-breakpoint
ALTER TABLE "promo_code" ADD COLUMN "system_purpose" varchar(32);--> statement-breakpoint
ALTER TABLE "referral_program" ADD COLUMN "referee_promo_code_id" uuid;--> statement-breakpoint
ALTER TABLE "referral_referee_redemption" ADD CONSTRAINT "referral_referee_redemption_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral_referee_redemption" ADD CONSTRAINT "referral_referee_redemption_referral_id_referral_id_fk" FOREIGN KEY ("referral_id") REFERENCES "public"."referral"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral_referee_redemption" ADD CONSTRAINT "referral_referee_redemption_promo_redemption_id_promo_redemption_id_fk" FOREIGN KEY ("promo_redemption_id") REFERENCES "public"."promo_redemption"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral_program" ADD CONSTRAINT "referral_program_referee_promo_code_id_promo_code_id_fk" FOREIGN KEY ("referee_promo_code_id") REFERENCES "public"."promo_code"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promo_code" ADD CONSTRAINT "ck_promo_code_system_purpose" CHECK ("promo_code"."system_purpose" IS NULL OR ("promo_code"."system_purpose" IN ('REFERRAL_REFEREE') AND "promo_code"."effect_kind" = 'DISCOUNT'));