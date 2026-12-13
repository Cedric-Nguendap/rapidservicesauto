CREATE TYPE "public"."maintenance_status" AS ENUM('planned', 'reminded', 'done', 'cancelled');--> statement-breakpoint
CREATE TABLE "maintenance_reminders" (
	"id" uuid PRIMARY KEY NOT NULL,
	"customer_vehicle_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"task" text NOT NULL,
	"due_date" date NOT NULL,
	"due_mileage" integer,
	"status" "maintenance_status" DEFAULT 'planned' NOT NULL,
	"intervention_id" uuid,
	"reminded_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "maintenance_reminders_mileage_chk" CHECK ("maintenance_reminders"."due_mileage" is null or "maintenance_reminders"."due_mileage" > 0)
);
--> statement-breakpoint
ALTER TABLE "maintenance_reminders" ADD CONSTRAINT "maintenance_reminders_customer_vehicle_id_customer_vehicles_id_fk" FOREIGN KEY ("customer_vehicle_id") REFERENCES "public"."customer_vehicles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_reminders" ADD CONSTRAINT "maintenance_reminders_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_reminders" ADD CONSTRAINT "maintenance_reminders_intervention_id_interventions_id_fk" FOREIGN KEY ("intervention_id") REFERENCES "public"."interventions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_reminders" ADD CONSTRAINT "maintenance_reminders_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "maintenance_reminders_vehicle_idx" ON "maintenance_reminders" USING btree ("customer_vehicle_id");--> statement-breakpoint
CREATE INDEX "maintenance_reminders_due_idx" ON "maintenance_reminders" USING btree ("due_date") WHERE "maintenance_reminders"."status" = 'planned';