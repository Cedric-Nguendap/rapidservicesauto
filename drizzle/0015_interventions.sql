CREATE TYPE "public"."intervention_assignment_role" AS ENUM('lead', 'assistant');--> statement-breakpoint
CREATE TYPE "public"."intervention_phase" AS ENUM('intake', 'diagnosis', 'awaiting_approval', 'awaiting_parts', 'in_progress', 'done', 'ready', 'released', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."intervention_media_phase" AS ENUM('before', 'during', 'after', 'diagnosis');--> statement-breakpoint
CREATE TYPE "public"."intervention_note_visibility" AS ENUM('internal', 'customer');--> statement-breakpoint
CREATE TYPE "public"."intervention_task_status" AS ENUM('todo', 'in_progress', 'done', 'cancelled');--> statement-breakpoint
CREATE TABLE "intervention_assignments" (
	"intervention_id" uuid NOT NULL,
	"mechanic_user_id" uuid NOT NULL,
	"role" "intervention_assignment_role" DEFAULT 'assistant' NOT NULL,
	"assigned_by" uuid,
	"assigned_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "intervention_assignments_intervention_id_mechanic_user_id_pk" PRIMARY KEY("intervention_id","mechanic_user_id")
);
--> statement-breakpoint
CREATE TABLE "intervention_media" (
	"id" uuid PRIMARY KEY NOT NULL,
	"intervention_id" uuid NOT NULL,
	"media_id" uuid NOT NULL,
	"phase" "intervention_media_phase" NOT NULL,
	"caption" text,
	"visible_to_customer" boolean DEFAULT false NOT NULL,
	"uploaded_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "intervention_notes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"intervention_id" uuid NOT NULL,
	"author_id" uuid,
	"body" text NOT NULL,
	"visibility" "intervention_note_visibility" DEFAULT 'internal' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "intervention_phase_history" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"intervention_id" uuid NOT NULL,
	"from_phase" "intervention_phase",
	"to_phase" "intervention_phase" NOT NULL,
	"changed_by" uuid,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "intervention_tasks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"intervention_id" uuid NOT NULL,
	"service_id" uuid,
	"description" text NOT NULL,
	"status" "intervention_task_status" DEFAULT 'todo' NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"completed_at" timestamp with time zone,
	"completed_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "intervention_time_entries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"intervention_id" uuid NOT NULL,
	"mechanic_user_id" uuid NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"duration_minutes" integer,
	"note" text,
	CONSTRAINT "intervention_time_entries_range_chk" CHECK ("intervention_time_entries"."ended_at" IS NULL OR "intervention_time_entries"."ended_at" >= "intervention_time_entries"."started_at")
);
--> statement-breakpoint
CREATE TABLE "interventions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"number" text NOT NULL,
	"customer_id" uuid NOT NULL,
	"customer_vehicle_id" uuid,
	"vehicle_text" text,
	"contact_name" text NOT NULL,
	"contact_phone" text,
	"contact_email" text,
	"appointment_id" uuid,
	"quote_id" uuid,
	"accepted_revision_id" uuid,
	"phase" "intervention_phase" DEFAULT 'intake' NOT NULL,
	"mileage_in" integer,
	"checked_in_at" timestamp with time zone DEFAULT now() NOT NULL,
	"estimated_completion_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"released_at" timestamp with time zone,
	"release_override" text,
	"reported_problem" text NOT NULL,
	"diagnosis" text,
	"work_to_do" text,
	"observations" text,
	"internal_notes" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "interventions_number_unique" UNIQUE("number"),
	CONSTRAINT "interventions_appointmentId_unique" UNIQUE("appointment_id"),
	CONSTRAINT "interventions_quoteId_unique" UNIQUE("quote_id"),
	CONSTRAINT "interventions_mileage_chk" CHECK ("interventions"."mileage_in" IS NULL OR "interventions"."mileage_in" >= 0)
);
--> statement-breakpoint
ALTER TABLE "intervention_assignments" ADD CONSTRAINT "intervention_assignments_intervention_id_interventions_id_fk" FOREIGN KEY ("intervention_id") REFERENCES "public"."interventions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intervention_assignments" ADD CONSTRAINT "intervention_assignments_mechanic_user_id_users_id_fk" FOREIGN KEY ("mechanic_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intervention_assignments" ADD CONSTRAINT "intervention_assignments_assigned_by_users_id_fk" FOREIGN KEY ("assigned_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intervention_media" ADD CONSTRAINT "intervention_media_intervention_id_interventions_id_fk" FOREIGN KEY ("intervention_id") REFERENCES "public"."interventions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intervention_media" ADD CONSTRAINT "intervention_media_media_id_media_assets_id_fk" FOREIGN KEY ("media_id") REFERENCES "public"."media_assets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intervention_media" ADD CONSTRAINT "intervention_media_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intervention_notes" ADD CONSTRAINT "intervention_notes_intervention_id_interventions_id_fk" FOREIGN KEY ("intervention_id") REFERENCES "public"."interventions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intervention_notes" ADD CONSTRAINT "intervention_notes_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intervention_phase_history" ADD CONSTRAINT "intervention_phase_history_intervention_id_interventions_id_fk" FOREIGN KEY ("intervention_id") REFERENCES "public"."interventions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intervention_phase_history" ADD CONSTRAINT "intervention_phase_history_changed_by_users_id_fk" FOREIGN KEY ("changed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intervention_tasks" ADD CONSTRAINT "intervention_tasks_intervention_id_interventions_id_fk" FOREIGN KEY ("intervention_id") REFERENCES "public"."interventions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intervention_tasks" ADD CONSTRAINT "intervention_tasks_service_id_garage_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."garage_services"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intervention_tasks" ADD CONSTRAINT "intervention_tasks_completed_by_users_id_fk" FOREIGN KEY ("completed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intervention_time_entries" ADD CONSTRAINT "intervention_time_entries_intervention_id_interventions_id_fk" FOREIGN KEY ("intervention_id") REFERENCES "public"."interventions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intervention_time_entries" ADD CONSTRAINT "intervention_time_entries_mechanic_user_id_users_id_fk" FOREIGN KEY ("mechanic_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interventions" ADD CONSTRAINT "interventions_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interventions" ADD CONSTRAINT "interventions_customer_vehicle_id_customer_vehicles_id_fk" FOREIGN KEY ("customer_vehicle_id") REFERENCES "public"."customer_vehicles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interventions" ADD CONSTRAINT "interventions_appointment_id_appointments_id_fk" FOREIGN KEY ("appointment_id") REFERENCES "public"."appointments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interventions" ADD CONSTRAINT "interventions_quote_id_quotes_id_fk" FOREIGN KEY ("quote_id") REFERENCES "public"."quotes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interventions" ADD CONSTRAINT "interventions_accepted_revision_id_quote_revisions_id_fk" FOREIGN KEY ("accepted_revision_id") REFERENCES "public"."quote_revisions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interventions" ADD CONSTRAINT "interventions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "intervention_assignments_user_idx" ON "intervention_assignments" USING btree ("mechanic_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "intervention_assignments_lead_uq" ON "intervention_assignments" USING btree ("intervention_id") WHERE "intervention_assignments"."role" = 'lead';--> statement-breakpoint
CREATE INDEX "intervention_media_intervention_idx" ON "intervention_media" USING btree ("intervention_id");--> statement-breakpoint
CREATE INDEX "intervention_notes_intervention_idx" ON "intervention_notes" USING btree ("intervention_id");--> statement-breakpoint
CREATE INDEX "intervention_phase_history_idx" ON "intervention_phase_history" USING btree ("intervention_id");--> statement-breakpoint
CREATE INDEX "intervention_tasks_intervention_idx" ON "intervention_tasks" USING btree ("intervention_id","position");--> statement-breakpoint
CREATE INDEX "intervention_time_entries_intervention_idx" ON "intervention_time_entries" USING btree ("intervention_id");--> statement-breakpoint
CREATE UNIQUE INDEX "intervention_time_entries_running_uq" ON "intervention_time_entries" USING btree ("mechanic_user_id") WHERE "intervention_time_entries"."ended_at" IS NULL;--> statement-breakpoint
CREATE INDEX "interventions_phase_idx" ON "interventions" USING btree ("phase");--> statement-breakpoint
CREATE INDEX "interventions_customer_idx" ON "interventions" USING btree ("customer_id");