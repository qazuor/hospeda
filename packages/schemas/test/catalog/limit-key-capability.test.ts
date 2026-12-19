import { describe, expect, it } from 'vitest';
import { getCatalogKey } from '../../src/catalog/key-catalog.js';
import {
    getLimitKeyCapability,
    LIMIT_KEY_CAPABILITY
} from '../../src/catalog/limit-key-capability.js';

describe('LIMIT_KEY_CAPABILITY (HOS-2292)', () => {
    it('seeds exactly the six limit→capability pairs the spec names', () => {
        expect(LIMIT_KEY_CAPABILITY).toEqual({
            max_venue_active_events: 'manage_venue_events',
            max_active_promotions: 'create_promotions',
            max_venue_guest_list_size: 'venue_guest_list',
            max_venue_event_notifications_per_month: 'venue_event_notifications',
            max_active_private_galleries: 'manage_experience_private_galleries',
            max_staff_accounts: 'staff_management'
        });
    });

    it('maps every entry to a real catalog limit and a real catalog entitlement', () => {
        for (const [limitKey, capabilityKey] of Object.entries(LIMIT_KEY_CAPABILITY)) {
            expect(getCatalogKey({ key: limitKey })?.kind, limitKey).toBe('limit');
            expect(getCatalogKey({ key: capabilityKey })?.kind, capabilityKey).toBe('entitlement');
        }
    });

    it('answers the capability of a declared limit and undefined for a limit without one', () => {
        expect(getLimitKeyCapability({ key: 'max_venue_active_events' })).toBe(
            'manage_venue_events'
        );
        expect(getLimitKeyCapability({ key: 'max_accommodations' })).toBeUndefined();
        expect(getLimitKeyCapability({ key: 'not_a_key' })).toBeUndefined();
    });
});
