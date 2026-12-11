-- Extensions PostgreSQL requises par le modèle de données (architecture §3).
-- pg_trgm   : recherche approchée sur les SKU et références OEM
-- unaccent  : recherche plein texte insensible aux accents
-- citext    : e-mails, codes promo et SKU insensibles à la casse
-- btree_gist: contrainte d'exclusion anti double réservation des rendez-vous
CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS unaccent;--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS citext;--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS btree_gist;
