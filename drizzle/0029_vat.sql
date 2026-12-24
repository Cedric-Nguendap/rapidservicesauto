ALTER TABLE "orders" DROP CONSTRAINT "orders_total_check";--> statement-breakpoint
ALTER TABLE "invoices" DROP CONSTRAINT "invoices_total_check";--> statement-breakpoint
ALTER TABLE "quote_revisions" DROP CONSTRAINT "quote_revisions_total_chk";--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "tax_rate_bps" integer;--> statement-breakpoint
-- Documents existants : prix saisis TTC, taxe seulement extraite. Les nouveaux documents ajoutent la TVA.
ALTER TABLE "orders" ADD COLUMN "prices_include_tax" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ALTER COLUMN "prices_include_tax" SET DEFAULT false;--> statement-breakpoint
-- Documents existants : prix saisis TTC, taxe seulement extraite. Les nouveaux documents ajoutent la TVA.
ALTER TABLE "invoices" ADD COLUMN "prices_include_tax" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "invoices" ALTER COLUMN "prices_include_tax" SET DEFAULT false;--> statement-breakpoint
-- Documents existants : prix saisis TTC, taxe seulement extraite. Les nouveaux documents ajoutent la TVA.
ALTER TABLE "quote_revisions" ADD COLUMN "prices_include_tax" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "quote_revisions" ALTER COLUMN "prices_include_tax" SET DEFAULT false;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_total_check" CHECK ("orders"."grand_total" = "orders"."subtotal" - "orders"."discount_total" + "orders"."shipping_total" + case when "orders"."prices_include_tax" then 0 else "orders"."tax_included" end);--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_total_check" CHECK ("invoices"."grand_total" = "invoices"."subtotal" - "invoices"."discount_total" + "invoices"."shipping_total" + case when "invoices"."prices_include_tax" then 0 else "invoices"."tax_total" end and "invoices"."grand_total" >= 0);--> statement-breakpoint
ALTER TABLE "quote_revisions" ADD CONSTRAINT "quote_revisions_total_chk" CHECK ("quote_revisions"."grand_total" = "quote_revisions"."subtotal_labor" + "quote_revisions"."subtotal_parts" + "quote_revisions"."subtotal_fees" - "quote_revisions"."discount_total" + case when "quote_revisions"."prices_include_tax" then 0 else "quote_revisions"."tax_total" end);--> statement-breakpoint
-- Taux des commandes existantes : celui qui était imprimé (ancien réglage « taxe incluse »).
UPDATE "orders" SET "tax_rate_bps" = (SELECT ("value" #>> '{}')::integer FROM "site_settings" WHERE "key" = 'billing.tax_rate_bps')
  WHERE "tax_included" > 0;--> statement-breakpoint
-- L'ancien taux (points de base) devient le taux de TVA en %, sans activer la TVA : l'admin décide.
INSERT INTO "site_settings" ("key", "value", "updated_by", "updated_at")
  SELECT 'billing.vat_rate', to_jsonb(round(("value" #>> '{}')::numeric / 100)::integer), "updated_by", now()
  FROM "site_settings" WHERE "key" = 'billing.tax_rate_bps' AND ("value" #>> '{}')::numeric >= 100
  ON CONFLICT ("key") DO NOTHING;--> statement-breakpoint
DELETE FROM "site_settings" WHERE "key" = 'billing.tax_rate_bps';
