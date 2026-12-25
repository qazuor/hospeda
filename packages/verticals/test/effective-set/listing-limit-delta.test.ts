/**
 * HOS-2669: a `LISTING`-scope add-on adds capacity to ITS listing only. The cached effective set
 * of a `user + vertical` never holds it; step 7 and the public gallery fold the listing's own
 * grants onto it (contract section 2.7, two-tranche fold).
 */
import { type CoverageSource, CoverageSourceSchema } from '@repo/billing-verticals-contract';
import { VerticalEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { resolveLimitStep } from '../../src/authorization/limit-step';
import { foldListingDelta } from '../../src/effective-set/fold';
import {
    resolveListingLimitDelta,
    resolveOwnerListingLimitDeltas
} from '../../src/effective-set/listing-limit-delta';
import { rehydrateEffectiveSet } from '../../src/effective-set-cache/snapshot';
import { createInMemoryCatalog, planVersionRow } from '../plan-catalog/in-memory-catalog-reader';

const USER = 'owner-1';
const VERTICAL = VerticalEnum.ACCOMMODATION;
const PHOTOS = 'max_photos_per_accommodation';
const LISTING_A = 'listing-a';
const LISTING_B = 'listing-b';

function setup() {
    const catalog = createInMemoryCatalog();
    const planId = catalog.addPlanVersion(
        planVersionRow({
            limits: [{ key: PHOTOS, value: 10, aggregationStrategy: 'SUM' }]
        })
    );
    const addonId = catalog.addAddonVersion({
        addonId: 'addon-photos',
        validity: 'WHILE_SUBSCRIPTION_ALIVE',
        validityDays: null,
        scopeType: 'LISTING',
        entitlements: [],
        limits: [{ key: PHOTOS, value: 5 }]
    });
    const subscription: CoverageSource = CoverageSourceSchema.parse({
        type: 'SUBSCRIPTION',
        reference: { kind: 'PLAN_VERSION', planVersionId: planId },
        scope: 'VERTICAL',
        target: null,
        since: new Date('2026-01-01'),
        until: new Date('2026-12-31'),
        charged: true,
        floor: null
    });
    const listingAddon = (target: string): CoverageSource =>
        CoverageSourceSchema.parse({
            type: 'ADDON',
            reference: { kind: 'ADDON_VERSION', addonVersionId: addonId },
            scope: 'LISTING',
            target,
            since: new Date('2026-01-01'),
            until: 'NO_KNOWN_DATE',
            charged: null,
            floor: null
        });
    const ports = (sources: readonly CoverageSource[]) => ({
        reader: catalog.reader,
        billing: { coverage: async () => ({ covered: true, sources: [...sources] }) },
        trials: { findTrial: async () => null },
        userId: USER,
        vertical: VERTICAL
    });
    return { subscription, listingAddon, ports };
}

const cachedSet = rehydrateEffectiveSet({
    version: 1,
    userId: USER,
    vertical: VERTICAL,
    hasLiveNonTrialTitle: true,
    inheritsTouristVip: false,
    entries: [{ key: PHOTOS, value: 10, strategy: 'SUM' }]
});

describe('foldListingDelta', () => {
    it('adds a SUM delta to the cached value', () => {
        expect(
            foldListingDelta({
                key: PHOTOS,
                base: 10,
                deltas: [{ value: 5, strategy: 'SUM' }]
            })
        ).toBe(15);
    });

    it('keeps the cached value when the listing has no delta', () => {
        expect(foldListingDelta({ key: PHOTOS, base: 10, deltas: [] })).toBe(10);
        expect(foldListingDelta({ key: PHOTOS, base: undefined, deltas: [] })).toBeUndefined();
    });

    it('reads an absent base as nothing, so the delta alone is the value', () => {
        expect(
            foldListingDelta({
                key: PHOTOS,
                base: undefined,
                deltas: [{ value: 5, strategy: 'SUM' }]
            })
        ).toBe(5);
    });

    it('takes the highest value for a MAX key', () => {
        expect(
            foldListingDelta({
                key: 'max_search_history_entries',
                base: 20,
                deltas: [{ value: 50, strategy: 'MAX' }]
            })
        ).toBe(50);
    });
});

describe('resolveOwnerListingLimitDeltas', () => {
    it('groups the LISTING grants of the key by target listing', async () => {
        const { subscription, listingAddon, ports } = setup();
        const result = await resolveOwnerListingLimitDeltas({
            ...ports([subscription, listingAddon(LISTING_A), listingAddon(LISTING_A)]),
            key: PHOTOS
        });
        expect([...result.keys()]).toEqual([LISTING_A]);
        expect(result.get(LISTING_A)?.map(({ value }) => value)).toEqual([5, 5]);
    });

    it('is empty without a live non-trial title (complements fold only under one)', async () => {
        const { listingAddon, ports } = setup();
        const result = await resolveOwnerListingLimitDeltas({
            ...ports([listingAddon(LISTING_A)]),
            key: PHOTOS
        });
        expect(result.size).toBe(0);
    });

    it('ignores another key', async () => {
        const { subscription, listingAddon, ports } = setup();
        const result = await resolveOwnerListingLimitDeltas({
            ...ports([subscription, listingAddon(LISTING_A)]),
            key: 'max_photos_per_venue'
        });
        expect(result.size).toBe(0);
    });
});

describe('step 7 with a per-listing add-on', () => {
    const step = async (args: { readonly listingId: string; readonly requested: number }) => {
        const { subscription, listingAddon, ports } = setup();
        return resolveLimitStep({
            userId: USER,
            vertical: VERTICAL,
            limit: { key: PHOTOS, requested: args.requested },
            effectiveSet: async () => cachedSet,
            listingId: args.listingId,
            listingLimitDelta: ({ listingId, key }) =>
                resolveListingLimitDelta({
                    ...ports([subscription, listingAddon(LISTING_A)]),
                    listingId,
                    key
                })
        });
    };

    it('lets the listing the add-on was bought for go past the plan cap', async () => {
        expect(await step({ listingId: LISTING_A, requested: 15 })).toEqual({ allowed: true });
        expect(await step({ listingId: LISTING_A, requested: 16 })).toMatchObject({
            allowed: false,
            reason: 'LIMIT_REACHED',
            max: 15
        });
    });

    it('never lets another listing of the same owner use it', async () => {
        expect(await step({ listingId: LISTING_B, requested: 10 })).toEqual({ allowed: true });
        expect(await step({ listingId: LISTING_B, requested: 11 })).toMatchObject({
            allowed: false,
            reason: 'LIMIT_REACHED',
            max: 10
        });
    });

    it('is unchanged when the request names no listing', async () => {
        const result = await resolveLimitStep({
            userId: USER,
            vertical: VERTICAL,
            limit: { key: PHOTOS, requested: 11 },
            effectiveSet: async () => cachedSet
        });
        expect(result).toMatchObject({ allowed: false, max: 10 });
    });
});
