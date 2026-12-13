CREATE TABLE "integration_configs" (
	"code" text PRIMARY KEY NOT NULL,
	"driver" text NOT NULL,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"secrets" text,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
