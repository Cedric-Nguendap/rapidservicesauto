CREATE TYPE "public"."quote_decision" AS ENUM('accepted', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."quote_decision_channel" AS ENUM('online', 'counter', 'phone');--> statement-breakpoint
CREATE TYPE "public"."quote_kind" AS ENUM('workshop', 'parts_only');--> statement-breakpoint
CREATE TYPE "public"."quote_line_type" AS ENUM('labor', 'part', 'fee', 'discount');--> statement-breakpoint
CREATE TYPE "public"."quote_status" AS ENUM('draft', 'sent', 'accepted', 'rejected', 'expired', 'cancelled', 'converted');--> statement-breakpoint
ALTER TYPE "public"."request_type" ADD VALUE IF NOT EXISTS 'workshop_quote';--> statement-breakpoint
CREATE TABLE "quote_decisions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"quote_id" uuid NOT NULL,
	"revision_id" uuid NOT NULL,
	"decision" "quote_decision" NOT NULL,
	"channel" "quote_decision_channel" NOT NULL,
	"recorded_by" uuid,
	"comment" text,
	"ip" text,
	"decided_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "quote_lines" (
	"id" uuid PRIMARY KEY NOT NULL,
	"revision_id" uuid NOT NULL,
	"line_type" "quote_line_type" NOT NULL,
	"service_id" uuid,
	"variant_id" uuid,
	"description" text NOT NULL,
	"quantity" numeric(10, 2) NOT NULL,
	"unit_price" bigint NOT NULL,
	"line_total" bigint NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "quote_lines_quantity_chk" CHECK ("quote_lines"."quantity" > 0),
	CONSTRAINT "quote_lines_price_chk" CHECK ("quote_lines"."unit_price" >= 0)
);
--> statement-breakpoint
CREATE TABLE "quote_revisions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"quote_id" uuid NOT NULL,
	"revision_number" integer NOT NULL,
	"valid_until" date NOT NULL,
	"subtotal_labor" bigint DEFAULT 0 NOT NULL,
	"subtotal_parts" bigint DEFAULT 0 NOT NULL,
	"subtotal_fees" bigint DEFAULT 0 NOT NULL,
	"discount_total" bigint DEFAULT 0 NOT NULL,
	"grand_total" bigint DEFAULT 0 NOT NULL,
	"tax_rate_bps" integer,
	"tax_total" bigint DEFAULT 0 NOT NULL,
	"notes_to_customer" text,
	"seller" jsonb,
	"sent_at" timestamp with time zone,
	"frozen_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quote_revisions_number_uq" UNIQUE("quote_id","revision_number"),
	CONSTRAINT "quote_revisions_total_chk" CHECK ("quote_revisions"."grand_total" = "quote_revisions"."subtotal_labor" + "quote_revisions"."subtotal_parts" + "quote_revisions"."subtotal_fees" - "quote_revisions"."discount_total")
);
--> statement-breakpoint
CREATE TABLE "quotes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"number" text NOT NULL,
	"customer_id" uuid NOT NULL,
	"customer_vehicle_id" uuid,
	"vehicle_text" text,
	"contact_name" text NOT NULL,
	"contact_phone" text,
	"contact_email" text,
	"request_id" uuid,
	"appointment_id" uuid,
	"kind" "quote_kind" NOT NULL,
	"status" "quote_status" DEFAULT 'draft' NOT NULL,
	"current_revision_id" uuid,
	"accepted_revision_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quotes_number_unique" UNIQUE("number")
);
--> statement-breakpoint
ALTER TABLE "quote_decisions" ADD CONSTRAINT "quote_decisions_quote_id_quotes_id_fk" FOREIGN KEY ("quote_id") REFERENCES "public"."quotes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_decisions" ADD CONSTRAINT "quote_decisions_revision_id_quote_revisions_id_fk" FOREIGN KEY ("revision_id") REFERENCES "public"."quote_revisions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_decisions" ADD CONSTRAINT "quote_decisions_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_lines" ADD CONSTRAINT "quote_lines_revision_id_quote_revisions_id_fk" FOREIGN KEY ("revision_id") REFERENCES "public"."quote_revisions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_lines" ADD CONSTRAINT "quote_lines_service_id_garage_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."garage_services"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_lines" ADD CONSTRAINT "quote_lines_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."product_variants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_revisions" ADD CONSTRAINT "quote_revisions_quote_id_quotes_id_fk" FOREIGN KEY ("quote_id") REFERENCES "public"."quotes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quote_revisions" ADD CONSTRAINT "quote_revisions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_customer_vehicle_id_customer_vehicles_id_fk" FOREIGN KEY ("customer_vehicle_id") REFERENCES "public"."customer_vehicles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_request_id_customer_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."customer_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_appointment_id_appointments_id_fk" FOREIGN KEY ("appointment_id") REFERENCES "public"."appointments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_current_revision_id_quote_revisions_id_fk" FOREIGN KEY ("current_revision_id") REFERENCES "public"."quote_revisions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_accepted_revision_id_quote_revisions_id_fk" FOREIGN KEY ("accepted_revision_id") REFERENCES "public"."quote_revisions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "quote_decisions_quote_idx" ON "quote_decisions" USING btree ("quote_id");--> statement-breakpoint
CREATE INDEX "quote_lines_revision_idx" ON "quote_lines" USING btree ("revision_id","position");--> statement-breakpoint
CREATE INDEX "quotes_status_idx" ON "quotes" USING btree ("status");--> statement-breakpoint
CREATE INDEX "quotes_customer_idx" ON "quotes" USING btree ("customer_id");--> statement-breakpoint
-- Une version envoyée au client est figée : ni elle ni ses lignes ne changent plus.
CREATE OR REPLACE FUNCTION quote_revision_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.frozen_at IS NOT NULL THEN
    RAISE EXCEPTION 'Version de devis figée : modification interdite' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;--> statement-breakpoint
CREATE TRIGGER quote_revisions_frozen BEFORE UPDATE OR DELETE ON quote_revisions
  FOR EACH ROW EXECUTE FUNCTION quote_revision_frozen();--> statement-breakpoint
CREATE OR REPLACE FUNCTION quote_line_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE revision uuid := CASE WHEN TG_OP = 'INSERT' THEN NEW.revision_id ELSE OLD.revision_id END;
BEGIN
  IF EXISTS (SELECT 1 FROM quote_revisions WHERE id = revision AND frozen_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Version de devis figée : lignes non modifiables' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;--> statement-breakpoint
CREATE TRIGGER quote_lines_frozen BEFORE INSERT OR UPDATE OR DELETE ON quote_lines
  FOR EACH ROW EXECUTE FUNCTION quote_line_frozen();
