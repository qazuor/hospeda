import { afterEach, describe, expect, it, vi } from 'vitest';

const { rows, selections, getDb } = vi.hoisted(() => {
    const rows: Array<Record<string, unknown>> = [];
    const selections: unknown[] = [];
    const query = {
        from: vi.fn(),
        innerJoin: vi.fn(),
        leftJoin: vi.fn(),
        where: vi.fn(),
        orderBy: vi.fn()
    };
    const db = {
        select: vi.fn((selection: unknown) => {
            selections.push(selection);
            return query;
        })
    };
    query.from.mockReturnValue(query);
    query.innerJoin.mockReturnValue(query);
    query.leftJoin.mockReturnValue(query);
    query.where.mockReturnValue(query);
    query.orderBy.mockImplementation(async () => rows);
    return { rows, selections, query, getDb: vi.fn(() => db) };
});

vi.mock('@repo/db', () => ({
    addonInstances: {
        id: {},
        ownerId: {},
        productId: {},
        addonVersionId: {},
        status: {},
        targetId: {},
        createdAt: {},
        endsAt: {},
        complementSubscriptionId: {}
    },
    addonProducts: {
        id: {},
        chargeKind: {},
        cycle: {},
        price: {},
        currency: {},
        compatibleVerticals: {}
    },
    addons: { id: {}, name: {}, slug: {} },
    addonVersions: { id: {}, scopeType: {}, addonId: {} },
    subscriptions: { id: {}, nextChargeAt: {} },
    accommodations: { id: {}, ownerId: {}, deletedAt: {}, name: {} },
    venues: { id: {}, ownerId: {}, deletedAt: {}, name: {} },
    experiences: { id: {}, ownerId: {}, deletedAt: {}, name: {} },
    getDb
}));

vi.mock('drizzle-orm', () => ({
    and: vi.fn(),
    asc: vi.fn(),
    eq: vi.fn(),
    inArray: vi.fn(),
    isNull: vi.fn()
}));

import {
    readOwnerAddonHoldings,
    readOwnerRecurringAddons
} from '../../../src/services/billing-addon/owner-recurring-addons.service';

afterEach(() => {
    rows.splice(0, rows.length);
    selections.splice(0, selections.length);
    vi.clearAllMocks();
});

describe('readOwnerRecurringAddons', () => {
    const future = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString();

    it('returns the catalog slug with the owner addon', async () => {
        rows.push({
            addonInstanceId: '2f0f3f6e-7d0b-4a55-9d0e-3d8f2a4b9c11',
            slug: 'extra-experiences-1',
            name: 'Extra Experience Listing (+1)',
            cycle: 'monthly',
            price: 120000,
            status: 'ACTIVE',
            targetId: null,
            scopeType: 'VERTICAL_SUBSCRIPTION',
            accommodationName: null,
            venueName: null,
            experienceName: null,
            compatibleVerticals: ['experience'],
            nextChargeAt: null
        });

        const result = await readOwnerRecurringAddons({
            userId: '3f0f3f6e-7d0b-4a55-9d0e-3d8f2a4b9c11'
        });

        expect(selections[0]).toHaveProperty('slug');
        expect(result.items[0]?.slug).toBe('extra-experiences-1');
    });

    it('exposes the scope, the verticals and the next renewal of the add-on subscription', async () => {
        rows.push(
            holdingRow({
                scopeType: 'VERTICAL_SUBSCRIPTION',
                compatibleVerticals: ['accommodation', 'venue'],
                nextChargeAt: new Date(future)
            })
        );

        const result = await readOwnerRecurringAddons({
            userId: '3f0f3f6e-7d0b-4a55-9d0e-3d8f2a4b9c11'
        });

        expect(selections[0]).toHaveProperty('nextChargeAt');
        expect(result.items[0]).toMatchObject({
            scopeType: 'VERTICAL_SUBSCRIPTION',
            verticals: ['accommodation', 'venue'],
            nextRenewalAt: future
        });
    });

    it('answers a null renewal when the add-on has no subscription date', async () => {
        rows.push(holdingRow({ nextChargeAt: null }));

        const result = await readOwnerRecurringAddons({
            userId: '3f0f3f6e-7d0b-4a55-9d0e-3d8f2a4b9c11'
        });

        expect(result.items[0]?.nextRenewalAt).toBeNull();
    });

    it('answers a null renewal when the stored charge date is already in the past', async () => {
        rows.push(holdingRow({ nextChargeAt: new Date(Date.now() - 60_000) }));

        const result = await readOwnerRecurringAddons({
            userId: '3f0f3f6e-7d0b-4a55-9d0e-3d8f2a4b9c11'
        });

        expect(result.items[0]?.nextRenewalAt).toBeNull();
    });

    it('uses the vertical of the listing for a LISTING add-on, as the holdings reader does', async () => {
        rows.push(
            holdingRow({
                scopeType: 'LISTING',
                targetId: '4f0f3f6e-7d0b-4a55-9d0e-3d8f2a4b9c11',
                compatibleVerticals: ['accommodation', 'venue'],
                venueId: '4f0f3f6e-7d0b-4a55-9d0e-3d8f2a4b9c11',
                venueName: 'Salon'
            })
        );

        const result = await readOwnerRecurringAddons({
            userId: '3f0f3f6e-7d0b-4a55-9d0e-3d8f2a4b9c11'
        });

        expect(result.items[0]?.verticals).toEqual(['venue']);
        expect(result.items[0]?.targetName).toBe('Salon');
    });
});

/** A row of the shared query, with the columns only the holdings reader maps. */
function holdingRow(overrides: Record<string, unknown>) {
    return {
        addonInstanceId: '2f0f3f6e-7d0b-4a55-9d0e-3d8f2a4b9c11',
        slug: 'extra-photos-20',
        name: 'Extra photos',
        chargeKind: 'PERIODICO',
        cycle: 'monthly',
        price: 1,
        currency: 'ARS',
        status: 'ACTIVE',
        targetId: null,
        scopeType: 'USER',
        accommodationName: null,
        venueName: null,
        experienceName: null,
        endsAt: null,
        compatibleVerticals: ['accommodation', 'venue'],
        accommodationId: null,
        venueId: null,
        experienceId: null,
        ...overrides
    };
}

describe('readOwnerAddonHoldings (HOS-2328)', () => {
    it('keeps a null end date (renews with the subscription) and spans the compatible verticals of a user-wide add-on', async () => {
        // Arrange
        rows.push(holdingRow({}));

        // Act
        const result = await readOwnerAddonHoldings({
            userId: '3f0f3f6e-7d0b-4a55-9d0e-3d8f2a4b9c11'
        });

        // Assert
        expect(result).toEqual([
            {
                slug: 'extra-photos-20',
                name: 'Extra photos',
                status: 'ACTIVE',
                endsAt: null,
                verticals: ['accommodation', 'venue'],
                listingGone: false
            }
        ]);
        expect(selections[0]).toHaveProperty('endsAt');
        expect(selections[0]).toHaveProperty('compatibleVerticals');
    });

    it('places a listing add-on in its target listing vertical, with its end date', async () => {
        // Arrange
        const endsAt = new Date('2026-12-01T00:00:00.000Z');
        rows.push(
            holdingRow({
                scopeType: 'LISTING',
                targetId: '4f0f3f6e-7d0b-4a55-9d0e-3d8f2a4b9c11',
                venueId: '4f0f3f6e-7d0b-4a55-9d0e-3d8f2a4b9c11',
                venueName: 'Bar',
                endsAt
            })
        );

        // Act
        const [holding] = await readOwnerAddonHoldings({
            userId: '3f0f3f6e-7d0b-4a55-9d0e-3d8f2a4b9c11'
        });

        // Assert
        expect(holding?.verticals).toEqual(['venue']);
        expect(holding?.endsAt).toBe(endsAt);
    });

    it('keeps a listing add-on whose listing is gone, flagged, in its only compatible vertical', async () => {
        // Arrange: the target join found no live listing (soft-deleted); billing may still charge it
        rows.push(
            holdingRow({
                scopeType: 'LISTING',
                targetId: '4f0f3f6e-7d0b-4a55-9d0e-3d8f2a4b9c11',
                compatibleVerticals: ['venue']
            })
        );

        // Act
        const result = await readOwnerAddonHoldings({
            userId: '3f0f3f6e-7d0b-4a55-9d0e-3d8f2a4b9c11'
        });

        // Assert
        expect(result).toEqual([
            {
                slug: 'extra-photos-20',
                name: 'Extra photos',
                status: 'ACTIVE',
                endsAt: null,
                verticals: ['venue'],
                listingGone: true
            }
        ]);
    });

    it('keeps a listing add-on whose listing is gone with no vertical when its product fits several', async () => {
        // Arrange
        rows.push(
            holdingRow({
                scopeType: 'LISTING',
                targetId: '4f0f3f6e-7d0b-4a55-9d0e-3d8f2a4b9c11',
                compatibleVerticals: ['accommodation', 'venue']
            })
        );

        // Act
        const [holding] = await readOwnerAddonHoldings({
            userId: '3f0f3f6e-7d0b-4a55-9d0e-3d8f2a4b9c11'
        });

        // Assert: never spread to every compatible vertical, never dropped
        expect(holding?.verticals).toEqual([]);
        expect(holding?.listingGone).toBe(true);
    });

    it('answers the instances route with only the additive HOS-2988 fields: no holdings-only column leaks', async () => {
        // Arrange
        rows.push(holdingRow({}));

        // Act
        const result = await readOwnerRecurringAddons({
            userId: '3f0f3f6e-7d0b-4a55-9d0e-3d8f2a4b9c11'
        });

        // Assert
        expect(Object.keys(result.items[0] ?? {})).toEqual([
            'addonInstanceId',
            'slug',
            'name',
            'chargeKind',
            'cycle',
            'price',
            'currency',
            'status',
            'targetId',
            'targetName',
            'scopeType',
            'verticals',
            'nextRenewalAt'
        ]);
    });
});

describe('one-time boosts (P-126)', () => {
    const userId = '3f0f3f6e-7d0b-4a55-9d0e-3d8f2a4b9c11';

    it('lists the active boosts apart, with their end date, and drops ended or pending ones', async () => {
        // Arrange
        const endsAt = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000);
        const boost = { chargeKind: 'UNA_VEZ', cycle: null, slug: 'visibility-boost-7d' };
        rows.push(
            holdingRow({ ...boost, endsAt }),
            holdingRow({ ...boost, endsAt: new Date(Date.now() - 60_000) }),
            holdingRow({ ...boost, status: 'PENDING_AUTHORIZATION' })
        );

        // Act
        const result = await readOwnerRecurringAddons({ userId });
        const holdings = await readOwnerAddonHoldings({ userId });

        // Assert
        expect(result.items).toEqual([]);
        expect(result.boosts).toEqual([
            expect.objectContaining({ slug: 'visibility-boost-7d', endsAt: endsAt.toISOString() })
        ]);
        expect(holdings).toEqual([]);
    });
});
