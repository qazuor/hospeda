import { CoverageSourceSchema } from '@repo/billing-verticals-contract';
import { EntitlementKeyEnum, VerticalEnum } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import { UnresolvedCoverageSourceError } from '../../src/effective-set/resolve-effective-set';
import type {
    ListingFeaturedPorts,
    ListingFeaturedRow
} from '../../src/featured/listing-featured-types';
import { syncListingFeatured } from '../../src/featured/sync-listing-featured';
import type {
    PlanCatalogReader,
    PlanVersionEffectsRow
} from '../../src/plan-catalog/catalog-reader';

const listingVerticals = [
    VerticalEnum.ACCOMMODATION,
    VerticalEnum.VENUE,
    VerticalEnum.EXPERIENCE
] as const;
type ListingVertical = (typeof listingVerticals)[number];

const sub = (id: string) =>
    CoverageSourceSchema.parse({
        type: 'SUBSCRIPTION',
        reference: { kind: 'PLAN_VERSION', planVersionId: id },
        scope: 'VERTICAL',
        target: null,
        since: new Date('2026-01-01'),
        until: new Date('2027-01-01'),
        charged: true,
        floor: null
    });
const addon = (target: string) =>
    CoverageSourceSchema.parse({
        type: 'ADDON',
        reference: { kind: 'ADDON_VERSION', addonVersionId: 'boost-v1' },
        scope: 'LISTING',
        target,
        since: new Date('2026-01-01'),
        until: new Date('2027-01-01'),
        charged: null,
        floor: null
    });
const rows = (): ListingFeaturedRow[] => ['A', 'B', 'C'].map((id) => ({ id, featured: false }));

function setup(
    options: {
        sources?: ReturnType<typeof sub>[];
        rowSet?: ListingFeaturedRow[];
        unresolved?: boolean;
        vertical?: ListingVertical;
    } = {}
) {
    const vertical = options.vertical ?? VerticalEnum.ACCOMMODATION;
    const writes = vi.fn(async () => true);
    const revalidate = vi.fn(async () => {});
    const coverage = vi.fn(async () => ({ covered: true, sources: [...(options.sources ?? [])] }));
    const addonEffects = new Map<string, PlanVersionEffectsRow>([
        [
            'boost-v1',
            {
                entitlements: [
                    {
                        key: EntitlementKeyEnum.FEATURED_LISTING,
                        planQuota: null,
                        aggregationStrategy: 'MAX'
                    }
                ],
                limits: []
            }
        ]
    ]);
    const reader: PlanCatalogReader & { addonEffects: Map<string, PlanVersionEffectsRow> } = {
        addonEffects,
        async findPlanVersion() {
            return null;
        },
        async findPlanVersionEffects({ id }) {
            const addonVersionEffects = this.addonEffects.get(id);
            if (addonVersionEffects) return addonVersionEffects;
            if (id === 'trial-v1' || id === 'floor-v1') return { entitlements: [], limits: [] };
            const featured =
                id === 'premium-v1'
                    ? [
                          {
                              key: EntitlementKeyEnum.FEATURED_LISTING,
                              planQuota: null,
                              aggregationStrategy: 'MAX' as const
                          }
                      ]
                    : [];
            return {
                entitlements: [
                    ...featured,
                    { key: 'write_reviews', planQuota: null, aggregationStrategy: 'MAX' as const }
                ],
                limits: [
                    {
                        key: 'max_accommodations',
                        value: id === 'basic-v1' ? 2 : 5,
                        aggregationStrategy: 'MAX' as const
                    }
                ]
            };
        },
        async findPlanVersionSummary({ id }) {
            return options.unresolved && id === 'broken-v1'
                ? null
                : {
                      id,
                      planId: id,
                      vertical,
                      rank: 1,
                      sellable: true,
                      current: true
                  };
        },
        async findSellableCurrentVersions() {
            return [
                {
                    id: 'premium-v1',
                    planId: 'premium',
                    vertical,
                    rank: 3,
                    sellable: true,
                    current: true
                }
            ];
        },
        async findCurrentPlanVersion({ planId }) {
            return planId === 'trial-v1'
                ? {
                      id: 'trial-v1',
                      planId,
                      vertical,
                      rank: 1,
                      sellable: false,
                      current: true
                  }
                : null;
        },
        async findAddonVersion({ id }) {
            return { addonId: id, validity: 'FIXED_DAYS', validityDays: 30, scopeType: 'LISTING' };
        },
        async findAddonVersionEffects({ id }) {
            return this.addonEffects.get(id) ?? { entitlements: [], limits: [] };
        }
    };
    const ports: ListingFeaturedPorts = {
        billing: { coverage },
        reader,
        unitOfWork: {
            runLocked: async (_args, work) =>
                work({
                    listOwnerListings: async () => options.rowSet ?? rows(),
                    setFeatured: writes
                })
        },
        afterCommit: { revalidate }
    };
    return { ports, writes, revalidate, coverage, reader };
}

const sync = (
    ports: ListingFeaturedPorts,
    vertical: ListingVertical = VerticalEnum.ACCOMMODATION
) => syncListingFeatured({ ports, userId: 'owner', vertical });

describe('HOS-1718 a plan that grants featured_listing features every listing of the owner', () => {
    it("a live subscription to a plan with featured_listing features all the owner's listings", async () => {
        const h = setup({ sources: [sub('premium-v1')] });
        const result = await sync(h.ports);
        expect(result.featuredOn).toEqual(['A', 'B', 'C']);
        expect(h.revalidate).toHaveBeenCalledWith({
            vertical: VerticalEnum.ACCOMMODATION,
            listingIds: ['A', 'B', 'C']
        });
    });
    it.each([
        true,
        false
    ])('HOS-3557 the child of an agreement features them by its plan alone (charged %s)', async (charged) => {
        // Arrange: a child is a plain SUBSCRIPTION source; `created-later` has no flag yet.
        const h = setup({
            vertical: VerticalEnum.VENUE,
            sources: [{ ...sub('premium-v1'), charged, until: 'NO_KNOWN_DATE' }],
            rowSet: [
                { id: 'first', featured: true },
                { id: 'created-later', featured: false }
            ]
        });
        // Act
        const result = await sync(h.ports, VerticalEnum.VENUE);
        // Assert
        expect(result).toEqual({ featuredOn: ['created-later'], featuredOff: [] });
    });
    it('a plan without featured_listing features nothing', async () => {
        const h = setup({ sources: [sub('basic-v1')] });
        await sync(h.ports);
        expect(h.writes).toHaveBeenCalledTimes(0);
    });
    it.each(
        listingVerticals
    )('an active Pro subscription without featured_listing clears every stale flag: %s', async (vertical) => {
        // Arrange
        const h = setup({
            vertical,
            sources: [sub('pro-v1')],
            rowSet: ['A', 'B', 'C'].map((id) => ({ id, featured: true }))
        });
        // Act
        const result = await sync(h.ports, vertical);
        // Assert
        expect(result).toEqual({ featuredOn: [], featuredOff: ['A', 'B', 'C'] });
        expect(h.writes).toHaveBeenCalledTimes(3);
        expect(h.revalidate).toHaveBeenCalledWith({
            vertical,
            listingIds: ['A', 'B', 'C']
        });
    });
    it.each(
        listingVerticals
    )('a visibility add-on keeps its Pro listing featured while the others clear: %s', async (vertical) => {
        // Arrange
        const h = setup({
            vertical,
            sources: [sub('pro-v1'), addon('B')],
            rowSet: ['A', 'B', 'C'].map((id) => ({ id, featured: true }))
        });
        // Act
        const result = await sync(h.ports, vertical);
        // Assert
        expect(result).toEqual({ featuredOn: [], featuredOff: ['A', 'C'] });
        expect(h.writes).toHaveBeenCalledTimes(2);
        expect(h.writes).not.toHaveBeenCalledWith(expect.objectContaining({ listingId: 'B' }));
    });
    it('when the plan lapses only the boosted listing stays featured', async () => {
        const h = setup({
            sources: [addon('B')],
            rowSet: ['A', 'B', 'C'].map((id) => ({ id, featured: true }))
        });
        const result = await sync(h.ports);
        expect(result.featuredOff).toEqual(['A', 'C']);
        expect(h.writes).toHaveBeenCalledTimes(2);
    });
    it('plan and boost read coverage once', async () => {
        const h = setup({ sources: [sub('premium-v1'), addon('A')] });
        await sync(h.ports);
        expect(h.coverage).toHaveBeenCalledTimes(1);
        expect(h.writes).toHaveBeenCalledTimes(3);
    });
    it('an active trial without a subscription does not feature listings (PM-627)', async () => {
        const source = CoverageSourceSchema.parse({
            type: 'TRIAL',
            reference: { kind: 'PLAN_VERSION', planVersionId: 'trial-v1' },
            scope: 'VERTICAL',
            target: null,
            since: new Date('2026-01-01'),
            until: new Date('2026-12-01'),
            charged: null,
            floor: null
        });
        const withTrial = setup({ sources: [source] });
        await expect(sync(withTrial.ports)).resolves.toEqual({ featuredOn: [], featuredOff: [] });
        expect(withTrial.writes).toHaveBeenCalledTimes(0);
        const withPremium = setup({ sources: [source, sub('premium-v1')] });
        await sync(withPremium.ports);
        expect(withPremium.writes).toHaveBeenCalledTimes(3);
    });
    it('a plan that cannot be resolved fails the sync and writes nothing', async () => {
        const h = setup({ sources: [sub('broken-v1')], unresolved: true });
        await expect(sync(h.ports)).rejects.toThrow(UnresolvedCoverageSourceError);
        expect(h.writes).toHaveBeenCalledTimes(0);
        expect(h.revalidate).toHaveBeenCalledTimes(0);
    });
});
