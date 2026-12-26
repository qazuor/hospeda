CREATE TABLE "agreement_version_item" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agreement_version_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"text" varchar(300) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agreement_version_line" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agreement_version_id" uuid NOT NULL,
	"vertical" varchar(32) NOT NULL,
	"plan_version_id" uuid NOT NULL,
	"plan_visibility" varchar(16) DEFAULT 'PRIVATE' NOT NULL,
	CONSTRAINT "ck_agreement_line_private" CHECK ("agreement_version_line"."plan_visibility" = 'PRIVATE')
);
--> statement-breakpoint
CREATE TABLE "agreement_version" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"agreement_id" uuid NOT NULL,
	"version_number" integer NOT NULL,
	"payment_method" varchar(16) NOT NULL,
	"amount_minor" integer NOT NULL,
	"currency" varchar(3) DEFAULT 'ARS' NOT NULL,
	"cycle" varchar(16) NOT NULL,
	"grace_days" integer,
	"change_kind" varchar(16) NOT NULL,
	"status" varchar(16) NOT NULL,
	"activated_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_agreement_version_payment_method" CHECK ("agreement_version"."payment_method" IN ('CARD','MANUAL')),
	CONSTRAINT "ck_agreement_version_status" CHECK ("agreement_version"."status" IN ('OFFERED', 'APPLYING', 'ACTIVE', 'SUPERSEDED', 'WITHDRAWN', 'FAILED', 'ENDED')),
	CONSTRAINT "ck_agreement_version_change_kind" CHECK ("agreement_version"."change_kind" IN ('INITIAL', 'DECREASE')),
	CONSTRAINT "ck_agreement_version_kind_status" CHECK (NOT ("agreement_version"."change_kind" = 'INITIAL' AND "agreement_version"."status" = 'APPLYING') AND NOT ("agreement_version"."change_kind" = 'DECREASE' AND "agreement_version"."status" = 'OFFERED')),
	CONSTRAINT "ck_agreement_version_closed_at" CHECK (("agreement_version"."status" IN ('SUPERSEDED','WITHDRAWN','FAILED','ENDED')) = ("agreement_version"."closed_at" IS NOT NULL)),
	CONSTRAINT "ck_agreement_version_activated_at" CHECK (("agreement_version"."status" IN ('ACTIVE','SUPERSEDED','ENDED')) = ("agreement_version"."activated_at" IS NOT NULL)),
	CONSTRAINT "ck_agreement_version_amount" CHECK ("agreement_version"."amount_minor" > 0 AND ("agreement_version"."payment_method" <> 'CARD' OR "agreement_version"."amount_minor" BETWEEN 1500 AND 200000000)),
	CONSTRAINT "ck_agreement_version_currency" CHECK ("agreement_version"."currency" = 'ARS'),
	CONSTRAINT "ck_agreement_version_cycle" CHECK ("agreement_version"."cycle" IN ('monthly','annual')),
	CONSTRAINT "ck_agreement_version_grace_days" CHECK ("agreement_version"."grace_days" >= 0),
	CONSTRAINT "ck_agreement_version_grace_method" CHECK (("agreement_version"."payment_method" = 'CARD') = ("agreement_version"."grace_days" IS NOT NULL)),
	CONSTRAINT "ck_agreement_version_grace_below_cycle" CHECK (("agreement_version"."cycle" = 'monthly' AND "agreement_version"."grace_days" < 28) OR ("agreement_version"."cycle" = 'annual' AND "agreement_version"."grace_days" < 365))
);
--> statement-breakpoint
CREATE TABLE "agreement" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_user_id" uuid NOT NULL,
	"trade_name" varchar(120) NOT NULL,
	"status" varchar(16) NOT NULL,
	"end_reason" varchar(32),
	"ended_at" timestamp with time zone,
	"internal_notes" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ck_agreement_status" CHECK ("agreement"."status" IN ('OFFERED', 'ACTIVE', 'ENDED', 'WITHDRAWN')),
	CONSTRAINT "ck_agreement_end_reason" CHECK ("agreement"."end_reason" IN ('CUSTOMER_CANCELLED', 'STAFF_CANCELLED', 'ARREARS', 'CHARGEBACK', 'REVOKED', 'PROVIDER_CANCELLED', 'FIRST_CHARGE_DECLINED', 'WITHDRAWN')),
	CONSTRAINT "ck_agreement_end_pair" CHECK (("agreement"."status" IN ('ENDED','WITHDRAWN')) = ("agreement"."ended_at" IS NOT NULL) AND ("agreement"."ended_at" IS NULL) = ("agreement"."end_reason" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "agreement_link" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"token_hash" char(64) NOT NULL,
	"customer_user_id" uuid NOT NULL,
	"agreement_version_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"locale" varchar(2) NOT NULL,
	"consumed_at" timestamp with time zone,
	"consumed_subscription_id" uuid,
	"revoked_at" timestamp with time zone,
	"revoke_reason" varchar(16),
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agreement_link_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "ck_agreement_link_token_hash" CHECK ("agreement_link"."token_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "ck_agreement_link_locale" CHECK ("agreement_link"."locale" IN ('es','en','pt')),
	CONSTRAINT "ck_agreement_link_revoke_reason" CHECK ("agreement_link"."revoke_reason" IN ('REGENERATED', 'VERSION_CLOSED', 'STAFF_REVOKED', 'ACTIVATED')),
	CONSTRAINT "ck_agreement_link_consumed_pair" CHECK (("agreement_link"."consumed_at" IS NULL) = ("agreement_link"."consumed_subscription_id" IS NULL)),
	CONSTRAINT "ck_agreement_link_revoked_pair" CHECK (("agreement_link"."revoked_at" IS NULL) = ("agreement_link"."revoke_reason" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "domain_event" DROP CONSTRAINT "domain_event_event_type_check";--> statement-breakpoint
ALTER TABLE "integration_client" DROP CONSTRAINT "integration_client_event_types_check";--> statement-breakpoint
ALTER TABLE "integration_event" DROP CONSTRAINT "integration_event_type_check";--> statement-breakpoint
ALTER TABLE "reconciliation_mark" DROP CONSTRAINT "ck_reconciliation_mark_reason";--> statement-breakpoint
ALTER TABLE "subscription" DROP CONSTRAINT "ck_subscription_payment_method";--> statement-breakpoint
ALTER TABLE "subscription" DROP CONSTRAINT "ck_subscription_class";--> statement-breakpoint
ALTER TABLE "subscription" DROP CONSTRAINT "ck_subscription_identity_not_null";--> statement-breakpoint
ALTER TABLE "subscription" DROP CONSTRAINT "ck_subscription_principal_anchor";--> statement-breakpoint
ALTER TABLE "referral" ADD COLUMN "first_charge_manual_payment_id" uuid;--> statement-breakpoint
ALTER TABLE "subscription" ADD COLUMN "payer_subscription_id" uuid;--> statement-breakpoint
ALTER TABLE "subscription" ADD COLUMN "agreement_version_id" uuid;--> statement-breakpoint
ALTER TABLE "agreement_version_item" ADD CONSTRAINT "agreement_version_item_agreement_version_id_agreement_version_id_fk" FOREIGN KEY ("agreement_version_id") REFERENCES "public"."agreement_version"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agreement_version_line" ADD CONSTRAINT "agreement_version_line_agreement_version_id_agreement_version_id_fk" FOREIGN KEY ("agreement_version_id") REFERENCES "public"."agreement_version"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agreement_version_line" ADD CONSTRAINT "agreement_version_line_vertical_vertical_id_fk" FOREIGN KEY ("vertical") REFERENCES "public"."vertical"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agreement_version_line" ADD CONSTRAINT "fk_agreement_line_version_vertical" FOREIGN KEY ("plan_version_id","vertical") REFERENCES "public"."plan_version"("id","vertical") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agreement_version_line" ADD CONSTRAINT "fk_agreement_line_version_visibility" FOREIGN KEY ("plan_version_id","plan_visibility") REFERENCES "public"."plan_version"("id","visibility") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agreement_version" ADD CONSTRAINT "agreement_version_agreement_id_agreement_id_fk" FOREIGN KEY ("agreement_id") REFERENCES "public"."agreement"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agreement_version" ADD CONSTRAINT "agreement_version_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agreement" ADD CONSTRAINT "agreement_customer_user_id_users_id_fk" FOREIGN KEY ("customer_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agreement" ADD CONSTRAINT "agreement_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agreement_link" ADD CONSTRAINT "agreement_link_customer_user_id_users_id_fk" FOREIGN KEY ("customer_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agreement_link" ADD CONSTRAINT "agreement_link_agreement_version_id_agreement_version_id_fk" FOREIGN KEY ("agreement_version_id") REFERENCES "public"."agreement_version"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agreement_link" ADD CONSTRAINT "agreement_link_consumed_subscription_id_subscription_id_fk" FOREIGN KEY ("consumed_subscription_id") REFERENCES "public"."subscription"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agreement_link" ADD CONSTRAINT "agreement_link_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_agreement_version_item_position" ON "agreement_version_item" USING btree ("agreement_version_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_agreement_version_line_vertical" ON "agreement_version_line" USING btree ("agreement_version_id","vertical");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_agreement_version_number" ON "agreement_version" USING btree ("agreement_id","version_number");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_agreement_version_one_offered" ON "agreement_version" USING btree ("agreement_id") WHERE "agreement_version"."status" = 'OFFERED';--> statement-breakpoint
CREATE UNIQUE INDEX "uq_agreement_version_one_applying" ON "agreement_version" USING btree ("agreement_id") WHERE "agreement_version"."status" = 'APPLYING';--> statement-breakpoint
CREATE UNIQUE INDEX "uq_agreement_version_one_active" ON "agreement_version" USING btree ("agreement_id") WHERE "agreement_version"."status" = 'ACTIVE';--> statement-breakpoint
CREATE UNIQUE INDEX "uq_agreement_one_offered_per_customer" ON "agreement" USING btree ("customer_user_id") WHERE "agreement"."status" = 'OFFERED';--> statement-breakpoint
CREATE UNIQUE INDEX "uq_agreement_one_active_per_customer" ON "agreement" USING btree ("customer_user_id") WHERE "agreement"."status" = 'ACTIVE';--> statement-breakpoint
CREATE UNIQUE INDEX "uq_agreement_link_open_agreement_version" ON "agreement_link" USING btree ("agreement_version_id") WHERE "agreement_link"."revoked_at" IS NULL AND "agreement_link"."consumed_at" IS NULL;--> statement-breakpoint
ALTER TABLE "referral" ADD CONSTRAINT "referral_first_charge_manual_payment_id_manual_payment_id_fk" FOREIGN KEY ("first_charge_manual_payment_id") REFERENCES "public"."manual_payment"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription" ADD CONSTRAINT "subscription_payer_subscription_id_subscription_id_fk" FOREIGN KEY ("payer_subscription_id") REFERENCES "public"."subscription"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription" ADD CONSTRAINT "subscription_agreement_version_id_agreement_version_id_fk" FOREIGN KEY ("agreement_version_id") REFERENCES "public"."agreement_version"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "idx_referral_first_charge_manual_payment_id" ON "referral" USING btree ("first_charge_manual_payment_id") WHERE "referral"."first_charge_manual_payment_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_subscription_payer" ON "subscription" USING btree ("payer_subscription_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_subscription_live_payer_per_version" ON "subscription" USING btree ("agreement_version_id") WHERE "subscription"."class" = 'ACUERDO' AND "subscription"."status" IN ('PENDING_AUTHORIZATION', 'ACTIVE', 'GRACE_PERIOD', 'PAUSED', 'SUSPENDED', 'CANCEL_SCHEDULED');--> statement-breakpoint
ALTER TABLE "domain_event" ADD CONSTRAINT "domain_event_event_type_check" CHECK ("domain_event"."event_type" IN ('agreement_version.failed', 'email.undeliverable', 'listing.created', 'listing.edited', 'listing.status_changed', 'listing.fix_request_opened', 'listing.fix_request_closed', 'trial.extended', 'trial.reopened', 'reconciliation.mark_opened', 'account.closed_on_request', 'partner_application.email_replaced', 'partner_application.wait_cancelled', 'partner_application.approved', 'partner_application.rejected', 'partner.claimed', 'partner.presence_moderation_changed', 'partner.billing_configured', 'partner.presence_emptied', 'subscription.provider_cancellation_decided', 'subscription.provider_cancelled_after_rejection', 'subscription.amount_mutation_decided', 'subscription.scheduled_change_applied', 'manual_payment.reimputed', 'reconciliation.mark_escalated', 'reconciliation.undercharge_detected', 'reconciliation.pause_gift_detected', 'billing_option.price_set', 'addon_instance.status_changed', 'addon_product.version_published'));--> statement-breakpoint
ALTER TABLE "integration_client" ADD CONSTRAINT "integration_client_event_types_check" CHECK ("integration_client"."event_types" <@ ARRAY['user.created', 'user.updated', 'listing.created', 'listing.updated', 'listing.status_changed', 'trial.started', 'trial.extended', 'trial.reopened', 'trial.ended', 'subscription.created', 'subscription.status_changed', 'subscription.plan_changed', 'payment.credited', 'payment.released', 'payment.refunded', 'payment.chargeback_reversed', 'account.closed', 'catalog.changed', 'agreement.version_changed']::varchar[]);--> statement-breakpoint
ALTER TABLE "integration_event" ADD CONSTRAINT "integration_event_type_check" CHECK ("integration_event"."type" IN ('user.created', 'user.updated', 'listing.created', 'listing.updated', 'listing.status_changed', 'trial.started', 'trial.extended', 'trial.reopened', 'trial.ended', 'subscription.created', 'subscription.status_changed', 'subscription.plan_changed', 'payment.credited', 'payment.released', 'payment.refunded', 'payment.chargeback_reversed', 'account.closed', 'catalog.changed', 'agreement.version_changed'));--> statement-breakpoint
ALTER TABLE "reconciliation_mark" ADD CONSTRAINT "ck_reconciliation_mark_reason" CHECK ("reconciliation_mark"."reason" IN ('REEMBOLSO_POR_CONFIRMAR', 'COBRO_POSTERIOR_A_LA_BAJA', 'COBRO_POSTERIOR_AL_GRANT', 'PAGO_PENDIENTE_SIN_RAMA', 'DIVERGENCIA_DE_MONTO', 'TRANSICION_NO_DECLARADA', 'PAGO_TARDIO_RECHAZADO', 'REANUDACION_NO_APLICADA', 'SUCESION_ABIERTA_SOBRE_FILA_MUERTA', 'FAN_OUT_DE_GRANT_INCOMPLETO', 'ADDON_SIN_APAGAR', 'COBRO_DURANTE_CORTESIA', 'CORTESIA_SIN_RE_EMITIR', 'COMPLEMENTO_CON_PERIODO_COBRADO_POR_OTRA_CAUSA', 'COMPLEMENTO_CON_PERIODO_COBRADO_POR_REVOCACION', 'CANCELACION_SIN_CONFIRMAR', 'CONTRACARGO', 'REEMBOLSO_FUERA_DEL_FLUJO', 'COBRO_SIN_REGISTRAR', 'COBRO_DUPLICADO', 'COBRO_DEL_PERIODO_SIN_RESOLVER', 'PAUSA_NO_APLICADA', 'ORDEN_PAGADA_SIN_INSTANCIA', 'IMPORTE_COBRADO_DE_MAS', 'HIJA_DE_ACUERDO_DESALINEADA', 'ACTIVACION_SOBRE_VERSION_CERRADA', 'VERSION_DE_ACUERDO_SIN_APLICAR', 'ADDON_SOBRE_HIJA_DE_ACUERDO', 'VIP_TURISTA_DUPLICADO_POR_ACUERDO'));--> statement-breakpoint
ALTER TABLE "referral" ADD CONSTRAINT "ck_referral_first_charge_one_source" CHECK ("referral"."first_charge_payment_id" IS NULL OR "referral"."first_charge_manual_payment_id" IS NULL);--> statement-breakpoint
ALTER TABLE "subscription" ADD CONSTRAINT "ck_subscription_agreement_child" CHECK (("subscription"."payment_method" = 'AGREEMENT') = ("subscription"."payer_subscription_id" IS NOT NULL) AND ("subscription"."payment_method" <> 'AGREEMENT' OR ("subscription"."class" = 'PRINCIPAL' AND "subscription"."billing_option_id" IS NULL AND "subscription"."succeeds_id" IS NULL AND "subscription"."succeeded_by_id" IS NULL AND "subscription"."authorization_window_ends_at" IS NULL)));--> statement-breakpoint
ALTER TABLE "subscription" ADD CONSTRAINT "ck_subscription_payer_shape" CHECK ("subscription"."class" <> 'ACUERDO' OR ("subscription"."vertical" IS NULL AND "subscription"."plan_version_id" IS NULL AND "subscription"."billing_option_id" IS NULL AND "subscription"."payment_method" IN ('CARD','MANUAL') AND "subscription"."payer_subscription_id" IS NULL AND "subscription"."succeeds_id" IS NULL AND "subscription"."succeeded_by_id" IS NULL));--> statement-breakpoint
ALTER TABLE "subscription" ADD CONSTRAINT "ck_subscription_agreement_version_owner" CHECK (("subscription"."class" = 'ACUERDO') = ("subscription"."agreement_version_id" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "subscription" ADD CONSTRAINT "ck_subscription_payment_method" CHECK ("subscription"."payment_method" IN ('CARD', 'MANUAL', 'AGREEMENT'));--> statement-breakpoint
ALTER TABLE "subscription" ADD CONSTRAINT "ck_subscription_class" CHECK ("subscription"."class" IN ('PRINCIPAL', 'COMPLEMENTO', 'LAPIDA', 'ACUERDO'));--> statement-breakpoint
ALTER TABLE "subscription" ADD CONSTRAINT "ck_subscription_identity_not_null" CHECK ("subscription"."class" = 'LAPIDA' OR ("subscription"."user_id" IS NOT NULL AND "subscription"."payment_method" IS NOT NULL AND ("subscription"."vertical" IS NOT NULL OR "subscription"."class" = 'ACUERDO')));--> statement-breakpoint
ALTER TABLE "subscription" ADD CONSTRAINT "ck_subscription_principal_anchor" CHECK ("subscription"."class" <> 'PRINCIPAL' OR ("subscription"."plan_version_id" IS NOT NULL AND ("subscription"."billing_option_id" IS NOT NULL OR "subscription"."payment_method" = 'AGREEMENT')));