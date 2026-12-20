ALTER TYPE "public"."consent_purpose" ADD VALUE 'marketing_whatsapp';--> statement-breakpoint
ALTER TYPE "public"."notification_channel" ADD VALUE 'whatsapp';--> statement-breakpoint
CREATE TABLE "whatsapp_bindings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"event_code" text NOT NULL,
	"with_file" boolean NOT NULL,
	"template_id" uuid NOT NULL,
	"variables" jsonb NOT NULL,
	"header_variable" text,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "whatsapp_templates" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"language" text NOT NULL,
	"category" text NOT NULL,
	"status" text NOT NULL,
	"reason" text,
	"header_format" text DEFAULT 'NONE' NOT NULL,
	"header_text" text,
	"body" text NOT NULL,
	"body_variables" integer DEFAULT 0 NOT NULL,
	"footer" text,
	"buttons" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "delivered_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "read_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "attachment" jsonb;--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "sms_fallback" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "provider_state" jsonb;--> statement-breakpoint
ALTER TABLE "whatsapp_bindings" ADD CONSTRAINT "whatsapp_bindings_template_id_whatsapp_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."whatsapp_templates"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "whatsapp_bindings_event_file_uq" ON "whatsapp_bindings" USING btree ("event_code","with_file");--> statement-breakpoint
CREATE UNIQUE INDEX "whatsapp_templates_name_language_uq" ON "whatsapp_templates" USING btree ("name","language");