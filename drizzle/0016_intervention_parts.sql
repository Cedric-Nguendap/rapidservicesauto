CREATE TYPE "public"."intervention_part_status" AS ENUM('planned', 'reserved', 'consumed', 'returned', 'cancelled');--> statement-breakpoint
CREATE TABLE "intervention_parts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"intervention_id" uuid NOT NULL,
	"variant_id" uuid,
	"description" text NOT NULL,
	"sku" text,
	"quantity" integer NOT NULL,
	"status" "intervention_part_status" DEFAULT 'planned' NOT NULL,
	"unit_price" bigint NOT NULL,
	"unit_cost" bigint,
	"added_by" uuid,
	"consumed_by" uuid,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "intervention_parts_quantity_chk" CHECK ("intervention_parts"."quantity" > 0),
	CONSTRAINT "intervention_parts_price_chk" CHECK ("intervention_parts"."unit_price" >= 0)
);
--> statement-breakpoint
ALTER TABLE "intervention_parts" ADD CONSTRAINT "intervention_parts_intervention_id_interventions_id_fk" FOREIGN KEY ("intervention_id") REFERENCES "public"."interventions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intervention_parts" ADD CONSTRAINT "intervention_parts_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."product_variants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intervention_parts" ADD CONSTRAINT "intervention_parts_added_by_users_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intervention_parts" ADD CONSTRAINT "intervention_parts_consumed_by_users_id_fk" FOREIGN KEY ("consumed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "intervention_parts_intervention_idx" ON "intervention_parts" USING btree ("intervention_id");