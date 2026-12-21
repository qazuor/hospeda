CREATE TABLE "r_experience_destination" (
	"experience_id" uuid NOT NULL,
	"destination_id" uuid NOT NULL,
	"is_primary" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "r_experience_destination_experience_id_destination_id_pk" PRIMARY KEY("experience_id","destination_id")
);
--> statement-breakpoint
ALTER TABLE "r_experience_destination" ADD CONSTRAINT "r_experience_destination_experience_id_experiences_id_fk" FOREIGN KEY ("experience_id") REFERENCES "public"."experiences"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "r_experience_destination" ADD CONSTRAINT "r_experience_destination_destination_id_destinations_id_fk" FOREIGN KEY ("destination_id") REFERENCES "public"."destinations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "r_experience_destination_destinationId_idx" ON "r_experience_destination" USING btree ("destination_id");--> statement-breakpoint
CREATE UNIQUE INDEX "r_experience_destination_onePrimary_idx" ON "r_experience_destination" USING btree ("experience_id") WHERE "r_experience_destination"."is_primary";--> statement-breakpoint
-- HOS-2640 backfill: every existing experience keeps its current destination_id as the PRIMARY row.
INSERT INTO "r_experience_destination" ("experience_id", "destination_id", "is_primary") SELECT "id", "destination_id", true FROM "experiences" ON CONFLICT DO NOTHING;
