import { UNLIMITED_LIMIT_VALUE } from './next-version-promotion-grants.js';

/**
 * Trial limits of complex units, hotel rooms and photos per unit (HOS-55, U1.3).
 *
 * The accommodation trial derives its limits from the sellable plans unless its own version
 * overrides the key. Storing the three keys here pins them, so publishing a complex or hotel
 * plan cannot change them for a trial. Overrides only: the trial gets no entitlement row, and
 * `pre_trial` gets no row at all (its draft photo cap is read from the trial).
 */
export const PRODUCTION_PLAN_UNIT_TRIAL_LIMIT_GRANTS = [
    {
        vertical: 'accommodation',
        slug: 'trial',
        limit: { key: 'max_complex_units', value: UNLIMITED_LIMIT_VALUE }
    },
    {
        vertical: 'accommodation',
        slug: 'trial',
        limit: { key: 'max_hotel_rooms', value: UNLIMITED_LIMIT_VALUE }
    },
    {
        vertical: 'accommodation',
        slug: 'trial',
        limit: { key: 'max_photos_per_unit', value: 5 }
    }
] as const;
