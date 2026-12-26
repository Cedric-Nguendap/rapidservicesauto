ALTER TYPE "public"."order_payment_method" ADD VALUE 'on_account';--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "credit_allowed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "credit_limit" bigint;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "payment_terms_days" integer;