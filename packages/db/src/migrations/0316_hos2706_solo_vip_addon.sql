-- HOS-2706 (owner decision 2026-12-18): the "Solo VIP" add-on. `vip_only_promotions` is included
-- only in Premium; Basico and Pro get it with this add-on, in the three verticals. Rows generated
-- by scripts/generate-catalog-sql.ts (GUARD:G18) from scripts/production-catalog/commercial-catalog.ts,
-- new rows only. The price (ARS 7.000 / month) is PROVISIONAL (D20b, reviewed in HOS-3155 before
-- production).
INSERT INTO "addon" ("id", "slug", "name", "description") VALUES
	('f2afce82-1a6c-593c-a9ea-cde35223ca86', 'solo-vip', 'Solo VIP promotions', 'Publish promotions reserved for your VIP guests in every vertical you list. Renews monthly.');
--> statement-breakpoint
INSERT INTO "addon_version" ("id", "addon_id", "validity", "validity_days", "scope_type") VALUES
	('33bce5e9-8590-5345-a009-dd659281baa0', 'f2afce82-1a6c-593c-a9ea-cde35223ca86', 'WHILE_SUBSCRIPTION_ALIVE', NULL, 'VERTICAL_SUBSCRIPTION');
--> statement-breakpoint
INSERT INTO "addon_version_entitlement" ("id", "addon_version_id", "key") VALUES
	('b4da79ce-d6d5-5d82-a335-f30215410fda', '33bce5e9-8590-5345-a009-dd659281baa0', 'vip_only_promotions');
--> statement-breakpoint
INSERT INTO "addon_product" ("id", "addon_id", "version_id", "price", "currency", "charge_kind", "cycle", "compatible_verticals") VALUES
	('ee43ecf9-c75b-5b61-bf2a-e029c60ee061', 'f2afce82-1a6c-593c-a9ea-cde35223ca86', '33bce5e9-8590-5345-a009-dd659281baa0', 700000, 'ARS', 'PERIODICO', 'monthly', '{accommodation,venue,experience}');
