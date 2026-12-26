ALTER TABLE "orders" ADD COLUMN "purchase_order_number" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "purchase_order_number" text;--> statement-breakpoint
ALTER TABLE "interventions" ADD COLUMN "purchase_order_number" text;