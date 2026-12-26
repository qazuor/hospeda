import type { ProposalAddonVersionRow, ProposalPlanVersionRow } from '@repo/db';
import { VerticalEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    buildProposalCatalog,
    toProposalPlanVersion
} from '../../../src/services/commercial-proposal/proposal-catalog.js';

function plan(overrides: Partial<ProposalPlanVersionRow> = {}): ProposalPlanVersionRow {
    return {
        planId: 'plan-1',
        planVersionId: 'version-1',
        vertical: 'accommodation',
        slug: 'owner-basico',
        name: 'Básico',
        role: null,
        rank: 1,
        sellable: true,
        current: true,
        inheritsTouristVip: false,
        entitlements: [],
        limits: [],
        ...overrides
    };
}

function addon(overrides: Partial<ProposalAddonVersionRow> = {}): ProposalAddonVersionRow {
    return {
        addonId: 'addon-1',
        addonVersionId: 'addon-version-1',
        slug: 'extra-photos-20',
        name: 'Fotos',
        scope: 'LISTING',
        compatibleVerticals: ['accommodation'],
        entitlements: [],
        limits: [{ key: 'max_photos_per_accommodation', value: 20 }],
        ...overrides
    };
}

const complementIds = (catalog: ReturnType<typeof buildProposalCatalog>, vertical: VerticalEnum) =>
    catalog[vertical].complements.map((entry) => entry.addonVersionId);

describe('buildProposalCatalog - plans', () => {
    it('puts each plan in its vertical, keeping the order, without BASE keys', () => {
        const catalog = buildProposalCatalog({
            planVersions: [
                plan({
                    planVersionId: 'a',
                    inheritsTouristVip: true,
                    entitlements: [
                        { key: 'publish_accommodations', quota: null },
                        { key: 'subscribe_to_plan', quota: null },
                        { key: 'recover_own_listing', quota: null }
                    ],
                    limits: [{ key: 'max_accommodations', value: 1 }]
                }),
                plan({ planVersionId: 'b', rank: 2 }),
                plan({ planVersionId: 'c', vertical: 'venue' })
            ],
            addonVersions: []
        });

        expect(catalog.accommodation.plans.map((entry) => entry.planVersionId)).toEqual(['a', 'b']);
        expect(catalog.venue.plans.map((entry) => entry.planVersionId)).toEqual(['c']);
        expect(catalog.accommodation.plans[0]).toEqual({
            planId: 'plan-1',
            planVersionId: 'a',
            slug: 'owner-basico',
            name: 'Básico',
            rank: 1,
            inheritsTouristVip: true,
            entitlements: [{ key: 'publish_accommodations', quota: null }],
            limits: [{ key: 'max_accommodations', value: 1 }]
        });
        expect(catalog.accommodation.allowedEntitlementKeys).toEqual(['publish_accommodations']);
    });

    it('answers every vertical, empty where nothing is offered', () => {
        const catalog = buildProposalCatalog({ planVersions: [], addonVersions: [] });

        expect(Object.keys(catalog).sort()).toEqual(Object.values(VerticalEnum).sort());
        expect(catalog.partner).toEqual({
            plans: [],
            complements: [],
            allowedEntitlementKeys: [],
            allowedLimitKeys: [],
            meteredEntitlementKeys: []
        });
    });
});

describe('buildProposalCatalog - complements', () => {
    it('offers LISTING and VERTICAL_SUBSCRIPTION add-ons of the vertical only', () => {
        const catalog = buildProposalCatalog({
            planVersions: [],
            addonVersions: [
                addon({ addonVersionId: 'listing' }),
                addon({ addonVersionId: 'subscription', scope: 'VERTICAL_SUBSCRIPTION' }),
                addon({ addonVersionId: 'user', scope: 'USER' }),
                addon({ addonVersionId: 'venue', compatibleVerticals: ['venue'] }),
                addon({
                    addonVersionId: 'featured-event',
                    entitlements: [{ key: 'featured_event', quota: null }]
                })
            ]
        });

        expect(complementIds(catalog, VerticalEnum.ACCOMMODATION)).toEqual([
            'listing',
            'subscription'
        ]);
        expect(complementIds(catalog, VerticalEnum.VENUE)).toEqual(['venue']);
    });

    it.each([
        ['only SUM limits', [], [{ key: 'max_photos_per_accommodation', value: 20 }], true],
        ['a feature', [{ key: 'featured_listing', quota: null }], [], false],
        ['a MAX limit', [], [{ key: 'max_compare_items', value: 2 }], false],
        [
            'a SUM and a MAX limit',
            [],
            [
                { key: 'max_favorites', value: 5 },
                { key: 'max_search_history_entries', value: 5 }
            ],
            false
        ]
    ])('allows a quantity for %s', (_name, entitlements, limits, expected) => {
        const catalog = buildProposalCatalog({
            planVersions: [],
            addonVersions: [addon({ entitlements, limits })]
        });

        expect(catalog.accommodation.complements[0]?.allowsQuantity).toBe(expected);
    });

    it('exposes the add-on as the builder reads it, without its compatible verticals', () => {
        const catalog = buildProposalCatalog({ planVersions: [], addonVersions: [addon()] });

        expect(catalog.accommodation.complements).toEqual([
            {
                addonId: 'addon-1',
                addonVersionId: 'addon-version-1',
                slug: 'extra-photos-20',
                name: 'Fotos',
                scope: 'LISTING',
                entitlements: [],
                limits: [{ key: 'max_photos_per_accommodation', value: 20 }],
                allowsQuantity: true
            }
        ]);
    });
});

describe('buildProposalCatalog - allowed and metered keys', () => {
    const catalog = buildProposalCatalog({
        planVersions: [
            plan({
                entitlements: [
                    { key: 'view_basic_stats', quota: null },
                    { key: 'can_use_calendar', quota: 0 }
                ],
                limits: [{ key: 'max_accommodations', value: 1 }]
            }),
            plan({
                planVersionId: 'version-2',
                entitlements: [
                    { key: 'view_basic_stats', quota: null },
                    { key: 'create_promotions', quota: 4 }
                ]
            })
        ],
        addonVersions: [
            addon({ entitlements: [{ key: 'featured_listing', quota: null }] }),
            addon({ addonVersionId: 'x', scope: 'USER', limits: [{ key: 'max_venues', value: 1 }] })
        ]
    }).accommodation;

    it('allows the commercial keys of public plans and eligible complements, once, sorted', () => {
        expect(catalog.allowedEntitlementKeys).toEqual([
            'can_use_calendar',
            'create_promotions',
            'featured_listing',
            'view_basic_stats'
        ]);
        expect(catalog.allowedLimitKeys).toEqual([
            'max_accommodations',
            'max_photos_per_accommodation'
        ]);
    });

    it('meters the features a plan stores with a quota, zero included', () => {
        expect(catalog.meteredEntitlementKeys).toEqual(['can_use_calendar', 'create_promotions']);
    });
});

describe('toProposalPlanVersion', () => {
    it('keeps the stored flags of a retired version and drops BASE keys', () => {
        const version = toProposalPlanVersion({
            row: plan({
                vertical: 'experience',
                current: false,
                sellable: false,
                entitlements: [{ key: 'subscribe_to_plan', quota: null }]
            })
        });

        expect(version).toMatchObject({
            vertical: VerticalEnum.EXPERIENCE,
            current: false,
            sellable: false,
            public: true,
            entitlements: []
        });
    });

    it('is not public for a plan with a role', () => {
        expect(toProposalPlanVersion({ row: plan({ role: 'trial' }) }).public).toBe(false);
    });
});
