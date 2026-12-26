import { describe, expect, it } from 'vitest';
import { getCatalogKey } from '../../src/catalog/key-catalog.js';
import {
    getLimitKeyCapability,
    LIMIT_KEY_CAPABILITY
} from '../../src/catalog/limit-key-capability.js';

describe('LIMIT_KEY_CAPABILITY (HOS-2292)', () => {
    it('seeds exactly the eight limit→capability pairs the specs name (HOS-3253 adds WhatsApp)', () => {
        expect(LIMIT_KEY_CAPABILITY).toEqual({
            max_venue_active_events: 'manage_venue_events',
            max_experience_departures: 'manage_experience_departures',
            max_active_promotions: 'create_promotions',
            max_venue_guest_list_size: 'venue_guest_list',
            max_venue_event_notifications_per_month: 'venue_event_notifications',
            max_active_private_galleries: 'manage_experience_private_galleries',
            max_staff_accounts: 'staff_management',
            max_whatsapp_interactions_per_month: 'whatsapp_assistant_access'
        });
    });

    it('maps every entry to a real catalog limit and a real catalog entitlement', () => {
        for (const [limitKey, capabilityKey] of Object.entries(LIMIT_KEY_CAPABILITY)) {
            expect(getCatalogKey({ key: limitKey })?.kind, limitKey).toBe('limit');
            expect(getCatalogKey({ key: capabilityKey })?.kind, capabilityKey).toBe('entitlement');
        }
    });

    it('answers the capability of a declared limit and undefined for an unknown key', () => {
        expect(getLimitKeyCapability({ key: 'max_venue_active_events' })).toBe(
            'manage_venue_events'
        );
        expect(getLimitKeyCapability({ key: 'max_experience_departures' })).toBe(
            'manage_experience_departures'
        );
        expect(getLimitKeyCapability({ key: 'max_whatsapp_interactions_per_month' })).toBe(
            'whatsapp_assistant_access'
        );
        expect(getLimitKeyCapability({ key: 'not_a_key' })).toBeUndefined();
    });

    it.each([
        'max_experiences',
        'max_photos_per_accommodation',
        'max_photos_per_venue',
        'max_photos_per_experience',
        'max_accommodations'
    ])('leaves %s without a capability', (key) => {
        expect(getLimitKeyCapability({ key })).toBeUndefined();
    });
});
