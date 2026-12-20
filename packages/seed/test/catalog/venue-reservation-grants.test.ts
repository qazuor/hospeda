import { UNLIMITED_LIMIT_VALUE } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    PRODUCTION_PLAN_VENUE_RESERVATION_ENTITLEMENT_GRANTS,
    PRODUCTION_PLAN_VENUE_RESERVATION_LIMIT_GRANTS
} from '../../src/catalog/next-version-entitlements.js';

describe('venue guest list and reservation grants (HOS-2283)', () => {
    it('grants only the owner-approved entitlement matrix and nothing to Basico or the trial', () => {
        // Arrange / Act
        const rows = PRODUCTION_PLAN_VENUE_RESERVATION_ENTITLEMENT_GRANTS.map(
            ({ vertical, slug, key }) => [vertical, slug, key]
        );

        // Assert
        expect(rows).toEqual([
            ['venue', 'venue-pro', 'venue_guest_list'],
            ['venue', 'venue-premium', 'venue_guest_list'],
            ['venue', 'venue-premium', 'venue_reservations'],
            ['venue', 'venue-premium', 'venue_group_reservations']
        ]);
        expect(rows.map(([, slug]) => slug)).not.toContain('venue-basico');
        expect(rows.map(([, slug]) => slug)).not.toContain('trial');
    });

    it('sets the guest-list cap to 100 on Pro, no cap on Premium and 10 on the trial', () => {
        // Arrange / Act
        const rows = PRODUCTION_PLAN_VENUE_RESERVATION_LIMIT_GRANTS.map(
            ({ vertical, slug, limit }) => [vertical, slug, limit.key, limit.value]
        );

        // Assert
        expect(rows).toEqual([
            ['venue', 'venue-pro', 'max_venue_guest_list_size', 100],
            ['venue', 'venue-premium', 'max_venue_guest_list_size', UNLIMITED_LIMIT_VALUE],
            ['venue', 'trial', 'max_venue_guest_list_size', 10]
        ]);
    });
});
