import { describe, expect, it } from 'vitest';
import { findEntitlementAddonOffer } from '../../../src/lib/billing/entitlement-addon-offer';

const offer = (over: Record<string, unknown> = {}) => ({
    productId: '11111111-1111-4111-8111-111111111111',
    addonVersionId: '22222222-2222-4222-8222-222222222222',
    slug: 'advanced-stats-venue',
    name: 'Advanced Statistics',
    description: null,
    chargeKind: 'PERIODICO' as const,
    cycle: 'monthly' as const,
    price: 800_000,
    currency: 'ARS' as const,
    compatibleVerticals: ['venue'],
    grantedKeys: ['view_advanced_stats'],
    scopeType: 'VERTICAL_SUBSCRIPTION' as const,
    validity: 'WHILE_SUBSCRIPTION_ALIVE' as const,
    validityDays: null,
    freeUnderGrantVerticals: [],
    ...over
});

describe('findEntitlementAddonOffer (HOS-2938)', () => {
    it('returns the offer compatible with the vertical that grants the key', () => {
        // Act
        const found = findEntitlementAddonOffer({
            offers: [offer()],
            vertical: 'venue',
            entitlementKey: 'view_advanced_stats'
        });

        // Assert
        expect(found).toEqual({
            slug: 'advanced-stats-venue',
            name: 'Advanced Statistics',
            price: 800_000,
            currency: 'ARS'
        });
    });

    it('never offers another vertical add-on that grants the same key', () => {
        // Arrange
        const offers = [offer({ compatibleVerticals: ['accommodation'] })];

        // Act / Assert
        expect(
            findEntitlementAddonOffer({
                offers,
                vertical: 'experience',
                entitlementKey: 'view_advanced_stats'
            })
        ).toBeNull();
    });

    it('returns null when the compatible offer grants another key', () => {
        expect(
            findEntitlementAddonOffer({
                offers: [offer({ grantedKeys: ['max_venues'] })],
                vertical: 'venue',
                entitlementKey: 'view_advanced_stats'
            })
        ).toBeNull();
    });

    it('picks the cheapest qualifying offer, ties by slug', () => {
        // Arrange
        const offers = [
            offer({ slug: 'b', price: 900_000 }),
            offer({ slug: 'c', price: 800_000 }),
            offer({ slug: 'a', price: 800_000 })
        ];

        // Act
        const found = findEntitlementAddonOffer({
            offers,
            vertical: 'venue',
            entitlementKey: 'view_advanced_stats'
        });

        // Assert
        expect(found?.slug).toBe('a');
    });

    it('returns null for an empty catalog', () => {
        expect(
            findEntitlementAddonOffer({
                offers: [],
                vertical: 'accommodation',
                entitlementKey: 'view_advanced_stats'
            })
        ).toBeNull();
    });
});
