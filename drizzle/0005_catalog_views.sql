-- Emplacement de stock par défaut (décision B22 : un seul emplacement actif au lancement).
INSERT INTO stock_locations (id, code, name, is_default) VALUES ('01900000-0000-7000-8000-000000000001', 'PRINCIPAL', 'Garage principal', true) ON CONFLICT DO NOTHING;--> statement-breakpoint
CREATE UNIQUE INDEX stock_locations_one_default ON stock_locations (is_default) WHERE is_default;--> statement-breakpoint
-- Mouvements de stock en ajout seul (§9.4, §23-7).
CREATE OR REPLACE FUNCTION refuse_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% est en ajout seul : % interdit', TG_TABLE_NAME, TG_OP USING ERRCODE = 'insufficient_privilege';
END;
$$;--> statement-breakpoint
CREATE TRIGGER stock_movements_append_only BEFORE UPDATE OR DELETE ON stock_movements
  FOR EACH ROW EXECUTE FUNCTION refuse_change();--> statement-breakpoint
-- Prix et disponibilité de chaque variante : source unique pour la vitrine, le panier, la commande et les devis.
-- Prix de base = prix promotionnel du produit s'il est en cours, sinon prix normal ; puis meilleure promotion active.
-- Arrondi au franc le plus proche, demi vers le haut (règle de platform/money).
CREATE VIEW variant_offers AS
SELECT v.id AS variant_id,
       v.product_id,
       v.price AS list_price,
       base.amount - coalesce(promo.discount, 0) AS final_price,
       promo.id AS promotion_id,
       coalesce(stock.available, 0)::int AS available
  FROM product_variants v
  JOIN products p ON p.id = v.product_id
  JOIN categories c ON c.id = p.category_id
 CROSS JOIN LATERAL (
   SELECT CASE WHEN v.sale_price IS NOT NULL
                AND (v.sale_starts_at IS NULL OR v.sale_starts_at <= now())
                AND (v.sale_ends_at IS NULL OR v.sale_ends_at > now())
               THEN v.sale_price ELSE v.price END AS amount
 ) base
  LEFT JOIN LATERAL (
   SELECT pr.id,
          least(base.amount, CASE pr.type WHEN 'percentage' THEN (base.amount * pr.value + 5000) / 10000 ELSE pr.value END) AS discount
     FROM promotions pr
    WHERE pr.is_active AND pr.starts_at <= now() AND (pr.ends_at IS NULL OR pr.ends_at > now())
      AND (pr.scope = 'all' OR EXISTS (
            SELECT 1 FROM promotion_targets t
             WHERE t.promotion_id = pr.id
               AND ((pr.scope = 'category' AND t.target_id = ANY (c.path))
                 OR (pr.scope = 'brand' AND t.target_id = p.brand_id)
                 OR (pr.scope = 'product' AND t.target_id = p.id))))
    ORDER BY discount DESC, pr.id
    LIMIT 1
 ) promo ON true
  LEFT JOIN LATERAL (
   SELECT sum(i.on_hand - i.reserved) AS available FROM inventory_items i WHERE i.variant_id = v.id
 ) stock ON true
 WHERE v.archived_at IS NULL;
