ALTER TABLE "staff_alerts" ADD COLUMN "also_requires" text;--> statement-breakpoint
ALTER TABLE "staff_alerts" ADD COLUMN "recipient_id" uuid;--> statement-breakpoint
-- Les administrateurs reçoivent toutes les alertes ; les autres, celles de leur métier (droit d'agir, pas de consulter).
INSERT INTO "role_permissions" ("role_id", "permission") SELECT "id", 'alerts.all' FROM "roles" WHERE "code" = 'admin' ON CONFLICT DO NOTHING;--> statement-breakpoint
UPDATE "staff_alerts" SET "permission" = 'orders.manage' WHERE "permission" = 'orders.read';--> statement-breakpoint
UPDATE "staff_alerts" SET "permission" = 'quotes.manage' WHERE "permission" = 'quotes.read';
