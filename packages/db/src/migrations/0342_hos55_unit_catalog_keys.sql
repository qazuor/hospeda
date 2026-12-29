-- Rows from pnpm gen:catalog-sql --load=catalog_key (HOS-55 delta). Keys only: no plan grants them yet.
INSERT INTO "catalog_key" ("key", "kind", "scope", "aggregation_strategy", "enforcement_strategy", "key_class", "counting_window") VALUES
	('view_unit_stats', 'entitlement', 'vertical', 'MAX', 'NONE', 'COMMERCIAL', NULL),
	('max_complex_units', 'limit', 'vertical', 'SUM', 'UNPUBLISH', 'COMMERCIAL', 'calendar_month'),
	('max_hotel_rooms', 'limit', 'vertical', 'SUM', 'UNPUBLISH', 'COMMERCIAL', 'calendar_month'),
	('max_photos_per_unit', 'limit', 'vertical', 'SUM', 'ARCHIVE', 'COMMERCIAL', 'calendar_month');
