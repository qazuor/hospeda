/**
 * HOS-55 U4.1 (HOS-4482, AC-4.1): what blocks the publication of each family. The publish button,
 * the batch reader and the account handoff answer the same over the same listings.
 */
import { type Accommodation, VerticalEnum } from '@repo/schemas';
import { AccommodationService } from '@repo/service-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The suite replaces both packages by default. Here they are the real ones, with the reads of the
// models replaced below: nothing reaches a database.
vi.mock('@repo/db', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/db')>())
}));
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/service-core')>())
}));

import {
    AccommodationMediaModel,
    accommodationModel,
    accommodationUnitGroupModel,
    accommodationUnitModel
} from '@repo/db';
import {
    evaluateListingPublishCompleteness,
    readIncompleteListingIds
} from '../../../src/services/listing-publication/listing-publish-completeness';
import { evaluateListingsPublishCompleteness } from '../../../src/services/listing-publication/listing-publish-completeness-batch';

const listing = (id: string, changes: Record<string, unknown> = {}): Accommodation =>
    ({
        id,
        description: 'Seis cabañas con parrilla y bajada propia al río.',
        extraInfo: {},
        policies: { minNights: 2 },
        videos: null,
        ...changes
    }) as unknown as Accommodation;

const LISTINGS = [
    listing('common', {
        family: 'SINGLE',
        extraInfo: { capacity: 4, bedrooms: 0, bathrooms: 1 }
    }),
    listing('common-empty', { family: 'SINGLE' }),
    listing('complex-ready', { family: 'COMPLEX' }),
    listing('complex-empty', { family: 'COMPLEX' }),
    listing('hotel-in-repair', { family: 'HOTEL' })
];
const EXPECTED = {
    'common-empty': ['capacity', 'bedrooms', 'bathrooms'],
    'complex-empty': ['readyUnit'],
    'hotel-in-repair': ['readyUnit']
};

const photo = (accommodationId: string, unitGroupId: string | null) => ({
    id: `photo-${accommodationId}-${unitGroupId}`,
    accommodationId,
    unitGroupId,
    url: `https://example.com/${accommodationId}.jpg`,
    isFeatured: unitGroupId === null,
    state: 'visible',
    moderationState: 'APPROVED',
    sortOrder: 0
});
const GROUPS = ['complex-ready', 'hotel-in-repair'].map((accommodationId) => ({
    id: `group-${accommodationId}`,
    accommodationId,
    name: 'Para 4',
    priceMinor: 4_500_000,
    capacity: 4,
    bedrooms: 0,
    bathrooms: 1
}));
const UNITS = GROUPS.map(({ id, accommodationId }) => ({
    accommodationId,
    unitGroupId: id,
    outOfService: accommodationId === 'hotel-in-repair'
}));

let readUnits: ReturnType<typeof vi.spyOn>;
let readGroups: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
    vi.spyOn(accommodationModel, 'findByIds').mockImplementation(
        async (ids) => LISTINGS.filter(({ id }) => ids.includes(id)) as never
    );
    // On the class: the service holds its own instance.
    vi.spyOn(AccommodationMediaModel.prototype, 'findByAccommodations').mockImplementation(
        async ({ accommodationIds, owner }) =>
            new Map(
                accommodationIds.map((id) => [
                    id,
                    [photo(id, null), ...(owner === 'all' ? [photo(id, `group-${id}`)] : [])]
                ])
            ) as never
    );
    readUnits = vi
        .spyOn(accommodationUnitModel, 'findByAccommodationIds')
        .mockImplementation(
            async ({ accommodationIds }) =>
                UNITS.filter((unit) => accommodationIds.includes(unit.accommodationId)) as never
        );
    readGroups = vi
        .spyOn(accommodationUnitGroupModel, 'findByAccommodationIds')
        .mockImplementation(
            async ({ accommodationIds }) =>
                GROUPS.filter((group) => accommodationIds.includes(group.accommodationId)) as never
        );
});
afterEach(() => {
    vi.restoreAllMocks();
});

const ACCOMMODATION = VerticalEnum.ACCOMMODATION;

describe('publish completeness by family', () => {
    it('the one by one reader asks a complex for a ready unit, not for its own rooms', async () => {
        const missing: Record<string, readonly string[]> = {};
        for (const item of LISTINGS) {
            const result = await evaluateListingPublishCompleteness({
                vertical: ACCOMMODATION,
                listing: item,
                media: {}
            });
            expect(result.complete).toBe(result.missing.length === 0);
            if (!result.complete) missing[item.id] = result.missing;
        }

        expect(missing).toEqual(EXPECTED);
    });

    it('the batch reader answers the same, with one read of units and one of groups', async () => {
        const result = await evaluateListingsPublishCompleteness({
            vertical: ACCOMMODATION,
            listings: LISTINGS
        });

        expect(Object.fromEntries(result)).toEqual(EXPECTED);
        expect(readUnits).toHaveBeenCalledTimes(1);
        expect(readGroups).toHaveBeenCalledTimes(1);
    });

    it('the account handoff leaves out a complex without a ready unit', async () => {
        const result = await readIncompleteListingIds({
            vertical: ACCOMMODATION,
            listingIds: LISTINGS.map(({ id }) => id)
        });

        expect(Object.fromEntries(result)).toEqual(EXPECTED);
    });

    it('common listings never read units nor groups', async () => {
        await evaluateListingsPublishCompleteness({
            vertical: ACCOMMODATION,
            listings: LISTINGS.slice(0, 2)
        });

        expect(readUnits).not.toHaveBeenCalled();
        expect(readGroups).not.toHaveBeenCalled();
    });

    it.each([
        ['common-empty', 'capacity, bedrooms, bathrooms'],
        ['complex-empty', 'readyUnit']
    ])('publishing %s answers 400 with what is missing', async (id, names) => {
        const accommodation = LISTINGS.find((item) => item.id === id) as Accommodation;

        await expect(
            new AccommodationService({}).assertPublishCompleteness({ accommodation })
        ).rejects.toMatchObject({
            code: 'VALIDATION_ERROR',
            message: `Cannot publish accommodation: missing ${names}`,
            reason: `PUBLISH_REQUIREMENTS_MISSING:${names.replaceAll(', ', ',')}`
        });
    });
});
