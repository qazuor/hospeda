import { UNLIMITED_LIMIT_VALUE } from './next-version-promotion-grants.js';

/**
 * Venue-event grants of HOS-2280. Split out of `next-version-entitlements.ts`
 * to keep that barrel under the line cap; it re-exports both lists so consumers
 * keep one import path. Commercial values live only in this seed catalog module.
 */

/** Boolean entitlements added to every version of the named venue plans. */
export const PRODUCTION_PLAN_VENUE_EVENT_ENTITLEMENT_GRANTS = [
    { vertical: 'venue', slug: 'venue-basico', key: 'manage_venue_events' },
    { vertical: 'venue', slug: 'venue-pro', key: 'venue_event_recurrence' },
    { vertical: 'venue', slug: 'venue-premium', key: 'venue_event_recurrence' },
    { vertical: 'venue', slug: 'venue-premium', key: 'venue_event_stats' }
] as const;

/** Active-event caps added to every paid venue plan and the venue trial override. */
export const PRODUCTION_PLAN_VENUE_EVENT_LIMIT_GRANTS = [
    {
        vertical: 'venue',
        slug: 'venue-basico',
        limit: { key: 'max_venue_active_events', value: 1 }
    },
    {
        vertical: 'venue',
        slug: 'venue-pro',
        limit: { key: 'max_venue_active_events', value: 10 }
    },
    {
        vertical: 'venue',
        slug: 'venue-premium',
        limit: { key: 'max_venue_active_events', value: UNLIMITED_LIMIT_VALUE }
    },
    {
        vertical: 'venue',
        slug: 'trial',
        limit: { key: 'max_venue_active_events', value: 1 }
    }
] as const;
