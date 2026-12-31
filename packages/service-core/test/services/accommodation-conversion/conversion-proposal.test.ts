/** HOS-55 U13.6 — the plan the admin starts from, and which plans fit a conversion. */
import {
    AccommodationTypeEnum,
    type ConversionPlan,
    ConversionPlanSchema,
    PriceCurrencyEnum
} from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    buildConversionProposal,
    type ConversionSource,
    findConversionPlanProblems
} from '../../../src/services/accommodation-conversion';
import { toPriceMinor } from '../../../src/services/accommodation-conversion/conversion-proposal';
import { countingIds, day, listing, photo, sourceOf, uuid } from './conversion.fixtures';

const propose = (source: ConversionSource, family: 'COMPLEX' | 'HOTEL' = 'COMPLEX') =>
    buildConversionProposal({ source, family, newId: countingIds() });

describe('conversion proposal', () => {
    it('gives each of two listings its own group and unit, the target first', () => {
        const plan = propose(sourceOf([listing(2), listing(1)]));

        expect(plan.groups.map(({ sourceListingId }) => sourceListingId)).toEqual([
            uuid(1),
            uuid(2)
        ]);
        expect(plan.groups[1]).toMatchObject({
            name: 'Cabin 2',
            saleMode: 'UNIT',
            priceMinor: 200_000,
            currency: PriceCurrencyEnum.ARS,
            capacity: 4,
            bedrooms: 1,
            bathrooms: 1,
            beds: []
        });
        expect(plan.units).toEqual(
            plan.groups.map(({ id, sourceListingId }, index) => ({
                id: expect.any(String),
                groupId: id,
                name: `Cabin ${index + 1}`,
                sourceListingId
            }))
        );
        expect(plan).toMatchObject({
            type: AccommodationTypeEnum.CABIN,
            unitNoun: 'CABIN',
            texts: { name: uuid(1), summary: uuid(1), description: uuid(1) }
        });
    });

    it('orders the origins of five listings from the oldest, whatever order they come in', () => {
        const listings = [
            listing(3, { createdAt: day(9) }),
            listing(5),
            listing(1, { createdAt: day(20) }),
            listing(4),
            listing(2)
        ];
        const plan = propose(sourceOf(listings));
        expect(plan.units.map(({ sourceListingId }) => sourceListingId)).toEqual(
            [1, 2, 4, 5, 3].map(uuid)
        );
        expect(propose(sourceOf([...listings].reverse()))).toEqual(plan);
    });

    it('answers a plan its schema accepts and that fits, for one, two and five listings', () => {
        for (const count of [1, 2, 5]) {
            const listings = Array.from({ length: count }, (_, index) =>
                listing(index + 1, { amenityIds: [uuid(700), uuid(701 + index)] })
            );
            const source = sourceOf(listings);
            const plan = propose(source);
            expect(ConversionPlanSchema.parse(plan)).toEqual(plan);
            expect(findConversionPlanProblems({ plan, source })).toEqual([]);
        }
    });

    it('makes an amenity of every listing general, and any other one of its units', () => {
        const plan = propose(
            sourceOf([
                listing(1, { amenityIds: [uuid(700), uuid(701)] }),
                listing(2, { amenityIds: [uuid(702), uuid(700)] }),
                listing(3, { amenityIds: [uuid(700), uuid(702)] })
            ])
        );
        const [first, second, third] = plan.groups.map(({ id }) => id);
        expect(plan.amenities).toEqual([
            { scope: 'ALL', amenityId: uuid(700) },
            { scope: 'UNIT', amenityId: uuid(701), groupIds: [first] },
            { scope: 'UNIT', amenityId: uuid(702), groupIds: [second, third] }
        ]);
    });

    it('never adds a feature of an origin by itself', () => {
        const source = sourceOf([listing(1), listing(2, { featureIds: [uuid(750)] })]);
        const plan = propose(source);
        expect(plan.addedFeatureIds).toEqual([]);
        expect(findConversionPlanProblems({ plan, source })).toEqual([]);
        expect(
            findConversionPlanProblems({
                plan: { ...plan, addedFeatureIds: [uuid(750)] },
                source
            })
        ).toEqual([]);
    });

    it('sends the photos of the origins to their group and keeps one cover, the target one', () => {
        const plan = propose(sourceOf([listing(1), listing(2)]));
        const originGroup = plan.groups[1]?.id;
        expect(plan.photos).toEqual([
            { destination: 'GENERAL', photoId: uuid(101) },
            { destination: 'GENERAL', photoId: uuid(102) },
            // It was the cover of its listing: now it is one more photo.
            { destination: 'GROUP', photoId: uuid(201), groupId: originGroup },
            { destination: 'GROUP', photoId: uuid(202), groupId: originGroup }
        ]);
        expect(plan.coverPhotoId).toBe(uuid(101));
    });

    it('never takes the cover of an origin, and leaves an archived photo archived', () => {
        const plan = propose(
            sourceOf([
                listing(1, { photos: [photo(uuid(101), { state: 'archived' })] }),
                listing(2)
            ])
        );
        expect(plan.coverPhotoId).toBeNull();
        expect(plan.photos[0]).toEqual({ destination: 'ARCHIVED', photoId: uuid(101) });
    });

    it('chooses no cover when nobody approved the one of the target, and the plan still fits', () => {
        const source = sourceOf([
            listing(1, { photos: [photo(uuid(101), { isFeatured: true, isApproved: false })] }),
            listing(2)
        ]);
        const plan = propose(source);
        expect(plan.coverPhotoId).toBeNull();
        expect(plan.photos[0]).toEqual({ destination: 'GENERAL', photoId: uuid(101) });
        expect(findConversionPlanProblems({ plan, source })).toEqual([]);
    });

    it('leaves the group without a price when the listing has none, and reads ARS by default', () => {
        const plan = propose(
            sourceOf([
                listing(1, { price: null }),
                listing(2, { price: { price: 50 } as never }),
                listing(3, { price: { price: 50, currency: 'USD' } as never }),
                listing(4, { price: { price: 50, currency: 'XXX' } as never })
            ])
        );
        expect(plan.groups.map(({ priceMinor, currency }) => [priceMinor, currency])).toEqual([
            [null, 'ARS'],
            [5000, 'ARS'],
            [5000, 'USD'],
            [null, 'ARS']
        ]);
    });

    it('rounds an amount with decimals on its decimal digits', () => {
        expect([1234.565, 1.005, 0.1 + 0.2, 8.575, 100].map(toPriceMinor)).toEqual([
            123_457, 101, 30, 858, 10_000
        ]);
        expect([0, -5, 0.004, 1e21, Number.NaN].map(toPriceMinor)).toEqual(Array(5).fill(null));
    });

    it('leaves out a value a group cannot hold', () => {
        const [group] = propose(
            sourceOf([
                listing(1, {
                    extraInfo: { capacity: 0, bedrooms: 51, bathrooms: 1.5 } as never
                })
            ])
        ).groups;
        expect(group).toMatchObject({ capacity: null, bedrooms: null, bathrooms: null });
    });

    it('tells apart the units of listings with the same name, and cuts a long one', () => {
        const long = 'x'.repeat(75);
        const plan = propose(
            sourceOf([
                listing(1, { name: 'The Pines' }),
                listing(2, { name: ' the pines ' }),
                listing(3, { name: long }),
                listing(4, { name: long })
            ])
        );
        expect(plan.units.map(({ name }) => name)).toEqual([
            'The Pines',
            'the pines 2',
            'x'.repeat(60),
            `${'x'.repeat(58)} 2`
        ]);
    });

    it('keeps the class of the target only when the category has it', () => {
        const motel = sourceOf([listing(1, { type: AccommodationTypeEnum.MOTEL })]);
        expect(propose(motel, 'HOTEL')).toMatchObject({ type: 'MOTEL', unitNoun: 'ROOM' });
        const complexType = propose(motel, 'COMPLEX').type;
        expect(complexType).not.toBe('MOTEL');
    });
});

describe('a plan that does not fit its conversion', () => {
    const source = sourceOf([
        listing(1, { amenityIds: [uuid(700)] }),
        listing(2, { photos: [photo(uuid(201), { state: 'archived' })] })
    ]);
    const base = propose(source);
    const foreign = uuid(999);
    const reasons = (plan: ConversionPlan) =>
        findConversionPlanProblems({ plan, source }).map(({ reason }) => reason);

    it.each<[string, Partial<ConversionPlan>, string]>([
        [
            'takes a text from a foreign listing',
            { texts: { ...base.texts, summary: foreign } },
            'UNKNOWN_LISTING'
        ],
        [
            'verifies the address of a foreign listing',
            {
                verifiedAddresses: [
                    {
                        listingId: foreign,
                        street: 'Street',
                        number: '1',
                        destinationId: uuid(800),
                        reason: 'Seen'
                    }
                ]
            },
            'UNKNOWN_LISTING'
        ],
        [
            'corrects the price of a foreign listing',
            {
                priceCorrections: [
                    {
                        listingId: foreign,
                        priceMinor: 100,
                        currency: PriceCurrencyEnum.ARS,
                        reason: 'Seen'
                    }
                ]
            },
            'UNKNOWN_LISTING'
        ],
        ['drops a listing', { units: base.units.slice(0, 1) }, 'LISTING_WITHOUT_UNIT'],
        [
            'takes a foreign photo',
            { photos: [...base.photos, { destination: 'GENERAL', photoId: foreign }] },
            'UNKNOWN_PHOTO'
        ],
        ['forgets a photo', { photos: base.photos.slice(1) }, 'PHOTO_WITHOUT_DESTINATION'],
        [
            'brings back an archived photo',
            {
                photos: base.photos.map(({ photoId }) => ({
                    destination: 'GENERAL' as const,
                    photoId
                }))
            },
            'PHOTO_ALREADY_ARCHIVED'
        ],
        [
            'adds an amenity no listing has',
            { amenities: [...base.amenities, { scope: 'ALL', amenityId: foreign }] },
            'UNKNOWN_AMENITY'
        ],
        ['adds a feature no listing has', { addedFeatureIds: [foreign] }, 'UNKNOWN_FEATURE'],
        ['forgets an amenity', { amenities: [] }, 'AMENITY_WITHOUT_SCOPE']
    ])('is refused when it %s', (_case, change, reason) => {
        expect(reasons({ ...base, ...change })).toEqual([reason]);
    });

    it('is refused when nobody approved its cover, and says which photo it is', () => {
        const pending = sourceOf([
            listing(1, {
                photos: [
                    photo(uuid(101), { isFeatured: true }),
                    photo(uuid(102), { isApproved: false })
                ]
            })
        ]);
        const plan = propose(pending);
        expect(findConversionPlanProblems({ plan, source: pending })).toEqual([]);
        expect(
            findConversionPlanProblems({
                plan: { ...plan, coverPhotoId: uuid(102) },
                source: pending
            })
        ).toEqual([{ reason: 'COVER_NOT_APPROVED', ids: [uuid(102)] }]);
    });

    it('is refused when it has a unit of a foreign listing', () => {
        const units = [
            ...base.units,
            {
                id: uuid(998),
                groupId: base.units[0]?.groupId ?? '',
                name: 'X',
                sourceListingId: foreign
            }
        ];
        expect(findConversionPlanProblems({ plan: { ...base, units }, source })).toEqual([
            { reason: 'UNKNOWN_LISTING', ids: [foreign] }
        ]);
    });

    it('is refused over the caps of groups and units of a listing', () => {
        const [group] = base.groups;
        const [unit] = base.units;
        if (!group || !unit) throw new Error('The proposal is empty');
        const plan = {
            ...base,
            groups: [...base.groups, ...Array.from({ length: 49 }, () => group)],
            units: [...base.units, ...Array.from({ length: 299 }, () => unit)]
        };
        expect(reasons(plan)).toEqual(['TOO_MANY_GROUPS', 'TOO_MANY_UNITS']);
    });
});
