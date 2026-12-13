CREATE UNIQUE INDEX "payments_one_active_per_invoice" ON "payments" USING btree ("invoice_id") WHERE "payments"."status" in ('initiated', 'submitted', 'pending');--> statement-breakpoint
CREATE INDEX "payments_invoice_idx" ON "payments" USING btree ("invoice_id");--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_target_check" CHECK (num_nonnulls("payments"."order_id", "payments"."invoice_id") <= 1);--> statement-breakpoint
-- Clé étrangère posée ici et non dans le schéma Drizzle : billing importe déjà le schéma payments (cycle).
ALTER TABLE "payments" ADD CONSTRAINT "payments_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id");
