CREATE TABLE "offline_operations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"type" text NOT NULL,
	"payload" jsonb NOT NULL,
	"status" text NOT NULL,
	"reference" text,
	"error" text,
	"performed_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_by" uuid,
	"resolved_at" timestamp with time zone,
	"resolution" text,
	CONSTRAINT "offline_operations_status_check" CHECK ("offline_operations"."status" in ('applied', 'conflict', 'dismissed'))
);
--> statement-breakpoint
ALTER TABLE "offline_operations" ADD CONSTRAINT "offline_operations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offline_operations" ADD CONSTRAINT "offline_operations_resolved_by_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "offline_operations_status_idx" ON "offline_operations" USING btree ("status","received_at");