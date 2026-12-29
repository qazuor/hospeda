/** HOS-55 U13.6 — what a conversion will do: what stays, moves, is lost and is stored. */
import { type ConversionPlan, PriceCurrencyEnum, UNLIMITED_LIMIT_VALUE } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    type BuildConversionPreviewInput,
    buildConversionPreview,
    buildConversionProposal,
    CONVERSION_LOST_ITEMS,
    type ConversionSource,
    computeConversionPlanHash
} from '../../../src/services/accommodation-conversion';
import {
    countingIds,
    day,
    listing,
    photo,
    sourceOf,
    uuid,
    withTargetPhoto
} from './conversion.fixtures';

const planOf = (source: ConversionSource): ConversionPlan =>
    withTargetPhoto(buildConversionProposal({ source, family: 'COMPLEX', newId: countingIds() }));

const preview = (
    source: ConversionSource,
    { plan = planOf(source), ...rest }: Partial<BuildConversionPreviewInput> = {}
) => buildConversionPreview({ source, plan, maxUnits: 10, unitsInUse: 0, ...rest });

/** The number of the listing each stored unit comes from. */
const storedListings = (source: ConversionSource, options: Partial<BuildConversionPreviewInput>) =>
    preview(source, options).plan.storedUnitIds.map((id) =>
        Number(
            planOf(source)
                .units.find((unit) => unit.id === id)
                ?.sourceListingId?.slice(-3)
        )
    );

const counts = (value: number) => ({
    reviews: value,
    conversations: value * 2,
    favorites: value * 3,
    calendars: value * 4,
    calendarExports: value * 5,
    promotions: value * 6
});

describe('conversion preview', () => {
    it('shows the listing that stays, with the chosen texts and the lowest price', () => {
        const source = sourceOf([listing(1), listing(2)]);
        const plan = planOf(source);
        const result = preview(source, {
            plan: { ...plan, texts: { ...plan.texts, summary: uuid(2) } }
        });
        expect(result.stays).toMatchObject({
            listingId: uuid(1),
            slug: 'cabin-1',
            name: 'Cabin 1',
            summary: 'Summary 2',
            description: 'Description 1',
            family: 'COMPLEX',
            priceFrom: { price: 1000, currency: 'ARS' },
            coverPhotoId: uuid(101)
        });
        expect(result.stays.groups.map(({ unitCount }) => unitCount)).toEqual([1, 1]);
        expect(result.notices).toEqual([]);
        expect(result.impediments).toEqual([]);
    });

    it('counts what moves from the origins, and the calendars of every listing', () => {
        const source = sourceOf([
            listing(1, { counts: counts(100) }),
            listing(2, { counts: counts(1) }),
            listing(3, { counts: counts(2) })
        ]);
        expect(preview(source).moves).toEqual({
            reviews: 3,
            conversations: 6,
            favorites: 9,
            photos: 4,
            calendars: 412,
            calendarExports: 515
        });
    });

    it('names the listings that disappear and what they lose; converting one loses nothing', () => {
        const merged = preview(sourceOf([listing(3), listing(1), listing(2)])).lost;
        expect(merged.listings).toEqual([
            { id: uuid(2), name: 'Cabin 2', slug: 'cabin-2' },
            { id: uuid(3), name: 'Cabin 3', slug: 'cabin-3' }
        ]);
        expect(merged.items).toEqual(CONVERSION_LOST_ITEMS);
        expect(preview(sourceOf([listing(1)])).lost).toEqual({
            listings: [],
            items: [],
            featureIds: []
        });
    });

    it('names the features of the origins that are lost, without the ones the plan adds', () => {
        const source = sourceOf([
            listing(1, { featureIds: [uuid(750)] }),
            listing(2, { featureIds: [uuid(753), uuid(750), uuid(751)] }),
            listing(3, { featureIds: [uuid(751), uuid(752)] })
        ]);
        const plan = planOf(source);
        expect(preview(source).lost.featureIds).toEqual([751, 752, 753].map(uuid));
        expect(
            preview(source, { plan: { ...plan, addedFeatureIds: [uuid(752)] } }).lost.featureIds
        ).toEqual([751, 753].map(uuid));
    });

    it('a listing taken down for lack of coverage competes for the cap after the visible ones', () => {
        const source = sourceOf([
            listing(1, { firstPublishedAt: day(30) }),
            listing(2, { publicationStatus: 'UNPUBLISHED_BY_BILLING' }),
            listing(3, { publicationStatus: 'UNPUBLISHED_BY_BILLING', firstPublishedAt: day(40) }),
            listing(4, { publicationStatus: 'UNPUBLISHED_BY_BILLING', price: null })
        ]);
        // The fourth is a draft only because its group is incomplete.
        expect(preview(source, { maxUnits: 2 }).plan.units.map(({ status }) => status)).toEqual([
            'PUBLISHED',
            'PUBLISHED',
            'STORED',
            'DRAFT'
        ]);
        // The visible one keeps its place, though the second was published before it.
        expect(storedListings(source, { maxUnits: 1 })).toEqual([2, 3]);
        expect(preview(source, { maxUnits: 0 }).plan).toMatchObject({
            planRequired: true,
            storedUnitIds: [0, 1, 2].map((index) => planOf(source).units[index]?.id)
        });
    });

    it.each<[string, string[], Partial<BuildConversionPreviewInput>, string[], number]>([
        [
            'the target is published',
            ['PUBLISHED', 'PUBLISHED', 'PUBLISHED'],
            { maxUnits: 1 },
            ['PUBLISHED', 'STORED', 'STORED'],
            5000
        ],
        [
            'every listing lost its coverage',
            Array(3).fill('UNPUBLISHED_BY_BILLING'),
            { maxUnits: 1 },
            ['PUBLISHED', 'STORED', 'STORED'],
            5000
        ],
        [
            'only the target lost its coverage',
            ['UNPUBLISHED_BY_BILLING', 'PUBLISHED', 'PUBLISHED'],
            { maxUnits: 1 },
            ['STORED', 'PUBLISHED', 'STORED'],
            3000
        ],
        [
            'the target is a draft',
            ['DRAFT', 'PUBLISHED', 'PUBLISHED'],
            { maxUnits: 1 },
            ['DRAFT', 'PUBLISHED', 'STORED'],
            3000
        ],
        [
            'the target is paused',
            ['PAUSED', 'PUBLISHED', 'PUBLISHED'],
            { maxUnits: 1 },
            ['DRAFT', 'PUBLISHED', 'STORED'],
            3000
        ],
        [
            'other listings take the whole cap',
            ['PUBLISHED', 'PUBLISHED', 'PUBLISHED'],
            { maxUnits: 2, unitsInUse: 2 },
            ['STORED', 'STORED', 'STORED'],
            1000
        ],
        [
            'every listing is a draft',
            ['DRAFT', 'DRAFT', 'DRAFT'],
            { maxUnits: 1 },
            ['DRAFT', 'DRAFT', 'DRAFT'],
            1000
        ]
    ])('shows the lowest visible price when %s', (_case, listingStatuses, cap, unitStatuses, price) => {
        const source = sourceOf(
            [5000, 3000, 1000].map((amount, index) =>
                listing(index + 1, {
                    price: { price: amount, currency: PriceCurrencyEnum.ARS },
                    publicationStatus: listingStatuses[index] as never
                })
            )
        );
        const result = preview(source, cap);
        expect(result.plan.units.map(({ status }) => status)).toEqual(unitStatuses);
        expect(result.stays.priceFrom).toEqual({ price, currency: 'ARS' });
    });

    it('AC-18.11: stores the newest units over the cap, and names them', () => {
        const source = sourceOf([1, 2, 3, 4, 5].map((number) => listing(number)));
        expect(storedListings(source, { maxUnits: 3 })).toEqual([4, 5]);
        const result = preview(source, { maxUnits: 3 });
        expect(result.plan).toMatchObject({ maxUnits: 3, unitsInUse: 0, planRequired: false });
        expect(result.plan.units.map(({ status }) => status)).toEqual([
            'PUBLISHED',
            'PUBLISHED',
            'PUBLISHED',
            'STORED',
            'STORED'
        ]);
    });

    it('orders by the first publication, not by the target nor by the creation', () => {
        const source = sourceOf([
            listing(1, { firstPublishedAt: day(30) }),
            listing(2),
            listing(3, { firstPublishedAt: day(1) })
        ]);
        expect(storedListings(source, { maxUnits: 1 })).toEqual([2, 1]);
    });

    it('takes out the units other listings already use', () => {
        const source = sourceOf([listing(1), listing(2), listing(3)]);
        expect(storedListings(source, { maxUnits: 4, unitsInUse: 2 })).toEqual([3]);
        expect(storedListings(source, { maxUnits: 1, unitsInUse: 5 })).toEqual([1, 2, 3]);
    });

    it('asks for a plan when it covers no unit and some listing is published', () => {
        const published = sourceOf([listing(1), listing(2, { publicationStatus: 'DRAFT' })]);
        expect(preview(published, { maxUnits: 0 }).plan.planRequired).toBe(true);
        const uncovered = sourceOf([listing(1, { publicationStatus: 'UNPUBLISHED_BY_BILLING' })]);
        expect(preview(uncovered, { maxUnits: 0 }).plan.planRequired).toBe(true);
        const drafts = sourceOf([listing(1, { publicationStatus: 'DRAFT' })]);
        expect(preview(drafts, { maxUnits: 0 }).plan.planRequired).toBe(false);
    });

    it('stores nothing without a cap', () => {
        const source = sourceOf([listing(1), listing(2)]);
        const { plan } = preview(source, { maxUnits: UNLIMITED_LIMIT_VALUE, unitsInUse: 9 });
        expect(plan).toMatchObject({ maxUnits: null, storedUnitIds: [] });
    });

    it('leaves as a draft the unit of an incomplete group or of an unpublished listing', () => {
        const source = sourceOf([
            listing(1),
            listing(2, { price: null }),
            listing(3, { publicationStatus: 'PAUSED' }),
            listing(4)
        ]);
        const result = preview(source, { maxUnits: 2 });
        // Neither of the two takes a place under the cap.
        expect(result.plan.units.map(({ status }) => status)).toEqual([
            'PUBLISHED',
            'DRAFT',
            'DRAFT',
            'PUBLISHED'
        ]);
        expect(result.notices).toEqual([
            { code: 'GROUP_INCOMPLETE', groupId: planOf(source).groups[1]?.id, missing: ['price'] }
        ]);
    });

    it('gives notice of what the admin and the owner should know', () => {
        const source = sourceOf(
            [
                listing(1, { photos: [photo(uuid(102))] }),
                listing(2, {
                    counts: counts(1),
                    photos: [photo(uuid(201)), photo(uuid(202), { state: 'archived' })]
                })
            ],
            3
        );
        const plan: ConversionPlan = {
            ...planOf(source),
            photos: [
                { destination: 'GENERAL', photoId: uuid(102) },
                { destination: 'ARCHIVED', photoId: uuid(201) },
                { destination: 'ARCHIVED', photoId: uuid(202) }
            ],
            verifiedAddresses: [
                {
                    listingId: uuid(2),
                    street: 'Street',
                    number: '1',
                    destinationId: uuid(800),
                    reason: 'Seen'
                }
            ],
            priceCorrections: [
                {
                    listingId: uuid(1),
                    priceMinor: 100,
                    currency: PriceCurrencyEnum.ARS,
                    reason: 'Asked'
                }
            ]
        };
        expect(preview(source, { plan }).notices).toEqual([
            {
                code: 'ADDRESS_CORRECTED',
                listingId: uuid(2),
                street: 'Street',
                number: '1',
                destinationId: uuid(800),
                reason: 'Seen'
            },
            { code: 'PRICE_CORRECTED', listingId: uuid(1) },
            // The one that already was archived is not news.
            { code: 'PHOTOS_ARCHIVED', count: 1 },
            { code: 'REPEATED_REVIEWS', count: 3 },
            { code: 'PROMOTIONS_ENDING', count: 6 },
            { code: 'GROUP_INCOMPLETE', groupId: plan.groups[0]?.id, missing: ['photo'] },
            { code: 'GROUP_INCOMPLETE', groupId: plan.groups[1]?.id, missing: ['photo'] },
            { code: 'NO_COVER' }
        ]);
    });
});

describe('hash of a plan', () => {
    const source = sourceOf([
        listing(1, {
            amenityIds: [uuid(701), uuid(700)],
            featureIds: [uuid(751), uuid(750)],
            faqs: [
                { id: uuid(600), updatedAt: day(1) },
                { id: uuid(601), updatedAt: day(1) }
            ]
        }),
        listing(2, { amenityIds: [uuid(700)] })
    ]);
    const plan = planOf(source);
    const hash = computeConversionPlanHash({ plan, source });
    const [target, origin] = source.listings as [ReturnType<typeof listing>, never];
    const hashWith = (change: Partial<ReturnType<typeof listing>>) =>
        computeConversionPlanHash({
            plan,
            source: { ...source, listings: [{ ...target, ...change }, origin] }
        });

    it('does not depend on the order of the rows, of the keys or of the unordered lists', () => {
        const shuffled = {
            ...source,
            listings: [...source.listings].reverse().map((item) => ({
                ...item,
                photos: [...item.photos].reverse(),
                faqs: [...item.faqs].reverse(),
                amenityIds: [...item.amenityIds].reverse(),
                featureIds: [...item.featureIds].reverse(),
                price: Object.fromEntries(Object.entries(item.price ?? {}).reverse()) as never
            }))
        };
        const samePlan = {
            ...plan,
            photos: [...plan.photos].reverse(),
            amenities: [...plan.amenities].reverse()
        };
        expect(computeConversionPlanHash({ plan: samePlan, source: shuffled })).toBe(hash);
        expect(hash).toMatch(/^[0-9a-f]{64}$/);
    });

    const address = (listingId: string) => ({
        listingId,
        street: 'Street',
        number: '1',
        destinationId: uuid(800),
        reason: 'Seen'
    });
    const correction = (listingId: string) => ({
        listingId,
        priceMinor: 100,
        currency: PriceCurrencyEnum.ARS,
        reason: 'Asked'
    });
    it.each<[string, (ids: string[]) => Partial<ConversionPlan>]>([
        [
            'the groups of an amenity',
            (groupIds) => ({ amenities: [{ scope: 'UNIT', amenityId: uuid(700), groupIds }] })
        ],
        ['the added features', (addedFeatureIds) => ({ addedFeatureIds })],
        ['the verified addresses', (ids) => ({ verifiedAddresses: ids.map(address) })],
        ['the corrected prices', (ids) => ({ priceCorrections: ids.map(correction) })]
    ])('does not depend on the order of %s', (_name, change) => {
        const hashOf = (ids: string[]) =>
            computeConversionPlanHash({ plan: { ...plan, ...change(ids) }, source });
        expect(hashOf([uuid(2), uuid(1)])).toBe(hashOf([uuid(1), uuid(2)]));
        expect(hashOf([uuid(1)])).not.toBe(hashOf([uuid(1), uuid(2)]));
    });

    it.each<[string, Partial<ReturnType<typeof listing>>]>([
        ['owner', { ownerId: uuid(901) }],
        ['publication status', { publicationStatus: 'PAUSED' }],
        ['first publication', { firstPublishedAt: day(3) }],
        ['deletion', { deletedAt: day(5) }],
        ['family', { family: 'COMPLEX' }],
        ['unit noun', { unitNoun: 'CABIN' }],
        ['class', { type: 'HOUSE' }],
        ['address', { slug: 'other' }],
        ['name', { name: 'Other' }],
        ['summary', { summary: 'Other' }],
        ['description', { description: 'Other' }],
        ['price', { price: { price: 1001, currency: 'ARS' } as never }],
        ['extra info', { extraInfo: { capacity: 9 } as never }],
        ['destination', { destinationId: uuid(801) }],
        ['street', { location: { street: 'Other' } as never }],
        ['photos', { photos: target.photos.slice(1) }],
        ['a photo', { photos: [photo(uuid(101), { updatedAt: day(2) }), photo(uuid(102))] }],
        ['questions', { faqs: [] }],
        ['amenities', { amenityIds: [uuid(700)] }],
        ['features', { featureIds: [uuid(750)] }],
        ['groups', { groups: [{ id: uuid(1), updatedAt: day(1) }] }],
        ['units', { units: [{ id: uuid(1), updatedAt: day(1) }] }],
        ['areas', { areas: [{ id: uuid(1), updatedAt: day(1) }] }]
    ])('changes with the %s of a listing', (_name, change) => {
        expect(hashWith(change)).not.toBe(hash);
    });

    it('changes when the first publication swaps which unit is stored', () => {
        const swapped = sourceOf([listing(1, { firstPublishedAt: day(3) }), listing(2)]);
        const original = sourceOf([listing(1), listing(2)]);
        expect(storedListings(original, { maxUnits: 1 })).toEqual([2]);
        expect(storedListings(swapped, { maxUnits: 1 })).toEqual([1]);
        const samePlan = planOf(original);
        expect(computeConversionPlanHash({ plan: samePlan, source: swapped })).not.toBe(
            computeConversionPlanHash({ plan: samePlan, source: original })
        );
    });

    it('ignores the counters and the repeated reviews', () => {
        expect(hashWith({ counts: counts(7) })).toBe(hash);
        expect(computeConversionPlanHash({ plan, source: { ...source, repeatedReviews: 4 } })).toBe(
            hash
        );
    });

    it('changes with the plan, also with the order of its groups', () => {
        for (const change of [
            { coverPhotoId: null },
            { addedFeatureIds: [uuid(750)] },
            { groups: [...plan.groups].reverse() }
        ] satisfies Partial<ConversionPlan>[]) {
            expect(computeConversionPlanHash({ plan: { ...plan, ...change }, source })).not.toBe(
                hash
            );
        }
    });
});
