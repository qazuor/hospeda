-- Rows from pnpm gen:catalog-sql --load=catalog_key (HOS-2259 delta). Keys only: no plan grants them yet.
INSERT INTO "catalog_key" ("key", "kind", "scope", "aggregation_strategy", "enforcement_strategy", "key_class", "counting_window") VALUES
	('venue_event_notifications', 'entitlement', 'vertical', 'MAX', 'NONE', 'COMMERCIAL', NULL),
	('venue_event_recurrence', 'entitlement', 'vertical', 'MAX', 'NONE', 'COMMERCIAL', NULL),
	('venue_event_stats', 'entitlement', 'vertical', 'MAX', 'NONE', 'COMMERCIAL', NULL),
	('venue_group_reservations', 'entitlement', 'vertical', 'MAX', 'NONE', 'COMMERCIAL', NULL),
	('venue_guest_list', 'entitlement', 'vertical', 'MAX', 'NONE', 'COMMERCIAL', NULL),
	('venue_reservations', 'entitlement', 'vertical', 'MAX', 'NONE', 'COMMERCIAL', NULL),
	('max_venue_active_events', 'limit', 'vertical', 'MAX', 'NONE', 'COMMERCIAL', 'calendar_month'),
	('max_venue_event_notifications_per_month', 'limit', 'vertical', 'SUM', 'DISABLE', 'COMMERCIAL', 'calendar_month'),
	('max_venue_guest_list_size', 'limit', 'vertical', 'MAX', 'NONE', 'COMMERCIAL', 'calendar_month');
