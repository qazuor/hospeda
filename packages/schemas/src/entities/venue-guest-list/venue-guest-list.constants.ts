/**
 * Constants of the venue guest list (HOS-2274).
 *
 * Every number the schemas, the service and the UI share lives here once. The
 * decisions behind them are the owner's of 2026-11-16 and 2026-11-18 (HOS-2260
 * OQ-1/3/7, HOS-2252 round 2 #18/#38).
 *
 * @module entities/venue-guest-list/venue-guest-list.constants
 */
import { UNLIMITED_LIMIT_VALUE } from '../../catalog/unlimited-limit.js';

/** Companions a guest may add when the venue did not configure another value. */
export const VENUE_GUEST_LIST_DEFAULT_MAX_COMPANIONS = 3;

/** Highest companions-per-entry value a venue may configure. */
export const VENUE_GUEST_LIST_MAX_COMPANIONS_CEILING = 10;

/**
 * Highest configurable capacity: the "unlimited" sentinel (int4 max).
 *
 * The column stores the capacity the venue CHOSE, never a plan-plus-add-on sum,
 * so the value always fits an `integer` column.
 */
export const VENUE_GUEST_LIST_CAPACITY_CEILING = UNLIMITED_LIMIT_VALUE;

/** Longest `closesBeforeStartMinutes` (24 h). `0` closes the list when the event starts. */
export const VENUE_GUEST_LIST_MAX_CLOSE_OFFSET_MINUTES = 1440;

/**
 * A guest cancels up to this many minutes before the occurrence starts
 * (owner decision 2026-11-16 #18; supersedes "until closing time").
 */
export const VENUE_GUEST_LIST_CANCEL_CUTOFF_MINUTES = 120;

/** A weekly event admits sign-ups only for dates within this many days ahead. */
export const VENUE_GUEST_LIST_WEEKLY_WINDOW_DAYS = 14;

/** Entries are anonymized this many days after their occurrence date. */
export const VENUE_GUEST_LIST_RETENTION_DAYS = 90;

/** Longest stored `display_name`. */
export const VENUE_GUEST_LIST_DISPLAY_NAME_MAX = 120;

/** Placeholder written over `display_name` when an entry is anonymized. */
export const VENUE_GUEST_LIST_ANONYMIZED_NAME = '-';

/** Sign-ups a single user may attempt per hour (rate limit of the POST). */
export const VENUE_GUEST_LIST_REGISTER_RATE_LIMIT_PER_HOUR = 10;

/** Fixed CSV header names, in column order. */
export const VENUE_GUEST_LIST_CSV_HEADERS = [
    'name',
    'party_size',
    'status',
    'registered_at'
] as const;
