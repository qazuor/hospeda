CREATE TABLE "newsletter_schedule_optouts" (
	"subscriber_id" uuid NOT NULL,
	"schedule_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "newsletter_schedule_optouts_subscriber_id_schedule_id_pk" PRIMARY KEY("subscriber_id","schedule_id")
);
--> statement-breakpoint
ALTER TABLE "newsletter_schedule_optouts" ADD CONSTRAINT "newsletter_schedule_optouts_subscriber_id_newsletter_subscribers_id_fk" FOREIGN KEY ("subscriber_id") REFERENCES "public"."newsletter_subscribers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "newsletter_schedule_optouts" ADD CONSTRAINT "newsletter_schedule_optouts_schedule_id_newsletter_schedules_id_fk" FOREIGN KEY ("schedule_id") REFERENCES "public"."newsletter_schedules"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "newsletter_schedule_optouts_schedule_idx" ON "newsletter_schedule_optouts" USING btree ("schedule_id");