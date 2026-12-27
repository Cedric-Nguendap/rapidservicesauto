CREATE TABLE "backup_mirrored_objects" (
	"visibility" text NOT NULL,
	"name" text NOT NULL,
	"generation" text NOT NULL,
	"copy_name" text NOT NULL,
	"size" bigint NOT NULL,
	"copied_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "backup_mirrored_objects_visibility_name_pk" PRIMARY KEY("visibility","name")
);
--> statement-breakpoint
CREATE TABLE "backup_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"trigger" text NOT NULL,
	"status" text NOT NULL,
	"scheduled_for" date,
	"requested_by" uuid,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"destination" text NOT NULL,
	"database_file" text,
	"database_bytes" bigint,
	"files_file" text,
	"files_bytes" bigint,
	"mirrored_count" integer DEFAULT 0 NOT NULL,
	"mirrored_bytes" bigint DEFAULT 0 NOT NULL,
	"offsite" boolean DEFAULT false NOT NULL,
	"notes" text,
	"error" text
);
--> statement-breakpoint
CREATE UNIQUE INDEX "backup_runs_one_running_idx" ON "backup_runs" USING btree ("status") WHERE status = 'running';--> statement-breakpoint
CREATE INDEX "backup_runs_started_idx" ON "backup_runs" USING btree ("started_at");