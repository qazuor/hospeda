CREATE TABLE "venue_event_subscription" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"venue_id" uuid NOT NULL,
	"venue_event_id" uuid NOT NULL,
	"remind_for_date" date,
	"reminded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by_id" uuid,
	"updated_by_id" uuid,
	"deleted_at" timestamp with time zone,
	"deleted_by_id" uuid
);
--> statement-breakpoint
CREATE TABLE "venue_follow" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"venue_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by_id" uuid,
	"updated_by_id" uuid,
	"deleted_at" timestamp with time zone,
	"deleted_by_id" uuid
);
--> statement-breakpoint
ALTER TABLE "venue_event_subscription" ADD CONSTRAINT "venue_event_subscription_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_event_subscription" ADD CONSTRAINT "venue_event_subscription_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_event_subscription" ADD CONSTRAINT "venue_event_subscription_venue_event_id_venue_events_id_fk" FOREIGN KEY ("venue_event_id") REFERENCES "public"."venue_events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_event_subscription" ADD CONSTRAINT "venue_event_subscription_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_event_subscription" ADD CONSTRAINT "venue_event_subscription_updated_by_id_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_event_subscription" ADD CONSTRAINT "venue_event_subscription_deleted_by_id_users_id_fk" FOREIGN KEY ("deleted_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_follow" ADD CONSTRAINT "venue_follow_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_follow" ADD CONSTRAINT "venue_follow_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_follow" ADD CONSTRAINT "venue_follow_created_by_id_users_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_follow" ADD CONSTRAINT "venue_follow_updated_by_id_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venue_follow" ADD CONSTRAINT "venue_follow_deleted_by_id_users_id_fk" FOREIGN KEY ("deleted_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "venueEventSubscription_active_uniq" ON "venue_event_subscription" USING btree ("user_id","venue_event_id") WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX "venueEventSubscription_eventId_idx" ON "venue_event_subscription" USING btree ("venue_event_id");--> statement-breakpoint
CREATE INDEX "venueEventSubscription_userId_idx" ON "venue_event_subscription" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "venueEventSubscription_venueId_idx" ON "venue_event_subscription" USING btree ("venue_id");--> statement-breakpoint
CREATE INDEX "venueEventSubscription_due_idx" ON "venue_event_subscription" USING btree ("remind_for_date") WHERE reminded_at IS NULL AND deleted_at IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "venueFollow_active_uniq" ON "venue_follow" USING btree ("user_id","venue_id") WHERE deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX "venueFollow_venueId_idx" ON "venue_follow" USING btree ("venue_id");--> statement-breakpoint
CREATE INDEX "venueFollow_userId_idx" ON "venue_follow" USING btree ("user_id");