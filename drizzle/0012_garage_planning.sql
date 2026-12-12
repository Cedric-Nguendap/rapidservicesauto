CREATE TYPE "public"."garage_pricing_type" AS ENUM('fixed', 'indicative', 'on_quote');--> statement-breakpoint
CREATE TYPE "public"."garage_resource_type" AS ENUM('lift', 'diagnostic_station', 'alignment_bench', 'generic');--> statement-breakpoint
CREATE TABLE "business_hours" (
	"id" uuid PRIMARY KEY NOT NULL,
	"weekday" smallint NOT NULL,
	"opens_at" time NOT NULL,
	"closes_at" time NOT NULL,
	CONSTRAINT "business_hours_weekday_chk" CHECK ("business_hours"."weekday" BETWEEN 1 AND 7),
	CONSTRAINT "business_hours_range_chk" CHECK ("business_hours"."opens_at" < "business_hours"."closes_at")
);
--> statement-breakpoint
CREATE TABLE "garage_closures" (
	"id" uuid PRIMARY KEY NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"reason" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "garage_closures_range_chk" CHECK ("garage_closures"."starts_at" < "garage_closures"."ends_at")
);
--> statement-breakpoint
CREATE TABLE "garage_resources" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"type" "garage_resource_type" NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "garage_services" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"short_description" text,
	"description" text,
	"pricing_type" "garage_pricing_type" NOT NULL,
	"price" bigint,
	"duration_minutes" integer,
	"conditions" text,
	"bookable_online" boolean DEFAULT false NOT NULL,
	"required_resource_type" "garage_resource_type",
	"image_media_id" uuid,
	"is_active" boolean DEFAULT true NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "garage_services_slug_unique" UNIQUE("slug"),
	CONSTRAINT "garage_services_price_chk" CHECK (("garage_services"."pricing_type" = 'on_quote' AND "garage_services"."price" IS NULL) OR ("garage_services"."pricing_type" <> 'on_quote' AND "garage_services"."price" > 0)),
	CONSTRAINT "garage_services_duration_chk" CHECK ("garage_services"."duration_minutes" IS NULL OR "garage_services"."duration_minutes" > 0),
	CONSTRAINT "garage_services_bookable_chk" CHECK (NOT "garage_services"."bookable_online" OR "garage_services"."duration_minutes" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "garage_closures" ADD CONSTRAINT "garage_closures_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "garage_services" ADD CONSTRAINT "garage_services_image_media_id_media_assets_id_fk" FOREIGN KEY ("image_media_id") REFERENCES "public"."media_assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "garage_closures_end_idx" ON "garage_closures" USING btree ("ends_at");--> statement-breakpoint
CREATE INDEX "garage_services_active_idx" ON "garage_services" USING btree ("position") WHERE "garage_services"."is_active";