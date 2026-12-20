import { UNLIMITED_LIMIT_VALUE } from './next-version-promotion-grants.js';

/**
 * Guest-list and reservation grants of HOS-2283. Split out of `next-version-entitlements.ts`
 * to keep that barrel under the line cap; it re-exports both lists so consumers keep one import
 * path. Commercial values live only in this seed catalog module.
 *
 * Basico receives nothing. «Only for nightlife venues» is NOT a grant: the rubro is an attribute
 * of the listing, resolved by `resolveListingSections`, never by the plan.
 */

/** Boolean entitlements added to every version of the named venue plans. */
export const PRODUCTION_PLAN_VENUE_RESERVATION_ENTITLEMENT_GRANTS = [
    { vertical: 'venue', slug: 'venue-pro', key: 'venue_guest_list' },
    { vertical: 'venue', slug: 'venue-premium', key: 'venue_guest_list' },
    { vertical: 'venue', slug: 'venue-premium', key: 'venue_reservations' },
    { vertical: 'venue', slug: 'venue-premium', key: 'venue_group_reservations' }
] as const;

/**
 * Guest-list places per event: 100 on Pro, no cap on Premium (owner, HOS-2253 decision 3), and 10
 * on the venue trial (owner, 16/11/2026) so a trial venue can try the list.
 */
export const PRODUCTION_PLAN_VENUE_RESERVATION_LIMIT_GRANTS = [
    {
        vertical: 'venue',
        slug: 'venue-pro',
        limit: { key: 'max_venue_guest_list_size', value: 100 }
    },
    {
        vertical: 'venue',
        slug: 'venue-premium',
        limit: { key: 'max_venue_guest_list_size', value: UNLIMITED_LIMIT_VALUE }
    },
    {
        vertical: 'venue',
        slug: 'trial',
        limit: { key: 'max_venue_guest_list_size', value: 10 }
    }
] as const;
