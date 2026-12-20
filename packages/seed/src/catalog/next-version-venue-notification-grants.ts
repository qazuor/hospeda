import { UNLIMITED_LIMIT_VALUE } from './next-version-promotion-grants.js';

/**
 * Follower-notice grants of HOS-2281 (monthly cap key from HOS-2259). Split out of
 * `next-version-entitlements.ts` to keep that barrel small; it re-exports both lists so
 * consumers keep one import path. Commercial values live only in this seed catalog module.
 *
 * Basico receives nothing. The venue trial gets no entitlement row: its effective set is derived
 * from the highest-rank version (owner decision, 16/11/2026). Its notice CAP is a closed-list
 * limit override added by HOS-2281 follow-up (owner, 20/12/2026), kept in its own list so the
 * already-applied migration 0245 keeps reading the paid-plan list only.
 */

/** Boolean entitlements added to every version of the named venue plans. */
export const PRODUCTION_PLAN_VENUE_NOTIFICATION_ENTITLEMENT_GRANTS = [
    { vertical: 'venue', slug: 'venue-pro', key: 'venue_event_notifications' },
    { vertical: 'venue', slug: 'venue-premium', key: 'venue_event_notifications' }
] as const;

/** Monthly follower-notice caps: 4 on Pro, no cap on Premium (owner comment on HOS-2281). */
export const PRODUCTION_PLAN_VENUE_NOTIFICATION_LIMIT_GRANTS = [
    {
        vertical: 'venue',
        slug: 'venue-pro',
        limit: { key: 'max_venue_event_notifications_per_month', value: 4 }
    },
    {
        vertical: 'venue',
        slug: 'venue-premium',
        limit: { key: 'max_venue_event_notifications_per_month', value: UNLIMITED_LIMIT_VALUE }
    }
] as const;

/**
 * Trial cap of follower notices per month: 2 (owner decision of 20/12/2026, HOS-2281
 * question 4). Provisional value, reviewed in HOS-3155. A trial OVERRIDE only: it never
 * adds a trial entitlement.
 */
export const PRODUCTION_PLAN_VENUE_NOTIFICATION_TRIAL_LIMIT_GRANTS = [
    {
        vertical: 'venue',
        slug: 'trial',
        limit: { key: 'max_venue_event_notifications_per_month', value: 2 }
    }
] as const;
