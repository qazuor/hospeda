/**
 * HOS-2265 (D26): the second version of the `advanced-stats-venue` add-on.
 *
 * The venue advanced-statistics add-on now gathers the per-event statistics
 * too, so its new version grants `view_advanced_stats` AND `venue_event_stats`
 * (a single add-on that gathers the stats, owner decision 2026-11-30). An
 * add-on version is immutable (extras 041), so the improvement is a NEW
 * `addon_version` plus a data-migration that re-anchors existing buyers — not
 * an edit of version 1.
 *
 * Ids are UUIDv5 over the same natural keys `scripts/generate-catalog-sql.ts`
 * derives (`addon:<slug>:version:2[:entitlement:<key>]`), so a fresh database
 * and a live one end with byte-identical rows. This module imports nothing, so
 * it never pulls `@repo/schemas` into the seed catalog at runtime.
 */

/** The add-on (`addon:advanced-stats-venue`), unchanged since HOS-2938. */
export const ADVANCED_STATS_VENUE_ADDON_ID = '91f83f2c-de47-511d-93bb-d7d040316a40';

/** The saleable product of the add-on (`addon:advanced-stats-venue:product:1`). */
export const ADVANCED_STATS_VENUE_PRODUCT_ID = '8026865a-1424-5592-9449-51bd984bf2d0';

/** Version 2 (`addon:advanced-stats-venue:version:2`). */
export const ADVANCED_STATS_VENUE_NEW_VERSION_ID = 'cc524712-f7de-5112-8843-79ee87244313';

/** What version 2 grants, with each row's deterministic id. */
export const ADVANCED_STATS_VENUE_NEW_VERSION_ENTITLEMENTS = [
    {
        id: 'd3fa3370-0d19-5bc6-b19d-bacfba2bb606',
        key: 'view_advanced_stats'
    },
    {
        id: '7efebb7c-5929-5575-b7d4-44c40591f291',
        key: 'venue_event_stats'
    }
] as const;
