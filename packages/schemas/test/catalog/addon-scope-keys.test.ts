import { describe, expect, it } from 'vitest';
import {
    checkAddonScopeCombination,
    LISTING_SCOPE_ENTITLEMENT_KEYS,
    LISTING_SCOPE_LIMIT_KEYS
} from '../../src/catalog/addon-scope-keys';
import { EntitlementKeyEnum, LimitKeyEnum } from '../../src/catalog/key-enums';

describe('checkAddonScopeCombination (HOS-2669)', () => {
    it.each([
        'VERTICAL_SUBSCRIPTION',
        'USER'
    ] as const)('lets %s grant any key, extra listings included', (scopeType) => {
        expect(
            checkAddonScopeCombination({
                scopeType,
                entitlements: [],
                limits: [{ key: LimitKeyEnum.MAX_ACCOMMODATIONS }]
            })
        ).toEqual({ supported: true });
    });

    it('lets a listing add-on grant a photo cap', () => {
        expect(
            checkAddonScopeCombination({
                scopeType: 'LISTING',
                entitlements: [],
                limits: [{ key: LimitKeyEnum.MAX_PHOTOS_PER_VENUE }]
            })
        ).toEqual({ supported: true });
    });

    it.each([
        EntitlementKeyEnum.FEATURED_LISTING,
        EntitlementKeyEnum.CAN_UPLOAD_ACCOMMODATION_VIDEO
    ])('lets a listing add-on grant the per-listing entitlement %s', (key) => {
        expect(
            checkAddonScopeCombination({ scopeType: 'LISTING', entitlements: [key], limits: [] })
        ).toEqual({ supported: true });
    });

    it('refuses extra listings per listing and names the key', () => {
        expect(
            checkAddonScopeCombination({
                scopeType: 'LISTING',
                entitlements: [],
                limits: [{ key: LimitKeyEnum.MAX_ACCOMMODATIONS }]
            })
        ).toEqual({ supported: false, key: LimitKeyEnum.MAX_ACCOMMODATIONS });
    });

    it('refuses an entitlement with no per-listing reader', () => {
        expect(
            checkAddonScopeCombination({
                scopeType: 'LISTING',
                entitlements: ['priority_support'],
                limits: []
            })
        ).toEqual({ supported: false, key: 'priority_support' });
    });

    it('refuses a listing add-on that grants nothing', () => {
        expect(
            checkAddonScopeCombination({ scopeType: 'LISTING', entitlements: [], limits: [] })
        ).toEqual({ supported: false, key: null });
    });

    it('keeps the supported sets exactly the keys that have a per-listing reader', () => {
        expect([...LISTING_SCOPE_LIMIT_KEYS].sort()).toEqual([
            'max_photos_per_accommodation',
            'max_photos_per_experience',
            'max_photos_per_venue'
        ]);
        expect([...LISTING_SCOPE_ENTITLEMENT_KEYS].sort()).toEqual([
            'can_upload_accommodation_video',
            'can_upload_experience_video',
            'can_upload_venue_video',
            'featured_listing'
        ]);
    });
});
