/** The one list of what stops a conversion (HOS-55 U13.7). */
import {
    type ConversionPlan,
    ConversionPlanVerifiedAddressSchema,
    PriceCurrencyEnum,
    ServiceErrorCode
} from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    assertNoImpediments,
    buildConversionProposal,
    type ConversionSource,
    findConversionImpediments
} from '../../../src/services/accommodation-conversion';
import {
    countingIds,
    listing,
    photo,
    sourceOf,
    uuid,
    withTargetPhoto
} from './conversion.fixtures';

/** A complete plan of the source: every group has a photo. */
const planOf = (source: ConversionSource): ConversionPlan =>
    withTargetPhoto(buildConversionProposal({ source, family: 'COMPLEX', newId: countingIds() }));

const found = (source: ConversionSource, plan: ConversionPlan = planOf(source)) =>
    findConversionImpediments({ source, plan });

const at = (street: string, number: string, extra: Record<string, string> = {}) =>
    ({ location: { street, number, ...extra } }) as never;

const verified = (listingId: string) => ({
    listingId,
    street: 'San Martin',
    number: '100',
    destinationId: uuid(800),
    reason: 'Seen on site'
});

const usd = { price: { price: 50, currency: PriceCurrencyEnum.USD } } as never;

describe('one calendar connected twice (AC-18.7)', () => {
    it('names the listings that share it, and no address of it', () => {
        const source = sourceOf([listing(1), listing(2), listing(3)], 0, [uuid(3), uuid(2)]);
        const details = {
            listingIds: [uuid(2), uuid(3)],
            unitName: null,
            listingName: 'Cabin 2'
        };
        expect(found(source)).toEqual([
            {
                code: 'CALENDAR_ALREADY_CONNECTED',
                listingIds: [uuid(2), uuid(3)],
                details
            }
        ]);
        expect(() => assertNoImpediments({ source, plan: planOf(source) })).toThrow(
            expect.objectContaining({ code: ServiceErrorCode.CALENDAR_ALREADY_CONNECTED, details })
        );
    });
});

describe('address (AC-18.16, AC-18.17)', () => {
    it('lets two apartments of one building through', () => {
        const source = sourceOf([
            listing(1, at('San Martin', '100', { floor: '1', apartment: 'A' })),
            listing(2, at('San Martin', '100', { floor: '2', apartment: 'B' }))
        ]);
        expect(found(source)).toEqual([]);
    });

    it.each([
        ['another street', at('Urquiza', '100')],
        ['another number', at('San Martin', '101')],
        ['another city', { destinationId: uuid(801) }],
        ['no number', at('San Martin', 's/n')],
        ['no location', { location: null }]
    ] as const)('blocks %s', (_name, overrides) => {
        const source = sourceOf([listing(1), listing(2, overrides)]);
        expect(found(source)).toEqual([
            {
                code: 'CONVERSION_ADDRESS_MISMATCH',
                listingIds: [uuid(2)],
                details: { listingIds: [uuid(2)] }
            }
        ]);
    });

    it('never takes two addresses that cannot be compared as equal', () => {
        const source = sourceOf([
            listing(1, at('San Martin', 's/n')),
            listing(2, at('San Martin', 's/n'))
        ]);
        expect(found(source)[0]?.listingIds).toEqual([uuid(1), uuid(2)]);
    });

    it('does not compare a lone listing', () => {
        expect(found(sourceOf([listing(1, { location: null })]))).toEqual([]);
    });

    it('takes the verified address instead of the one of the listing, only to compare', () => {
        const source = sourceOf([listing(1), listing(2, at('San Martin', 's/n'))]);
        const plan = { ...planOf(source), verifiedAddresses: [verified(uuid(2))] };
        const before = JSON.stringify(source);
        expect(found(source, plan)).toEqual([]);
        expect(JSON.stringify(source)).toBe(before);
    });

    it('requires a reason that is not blank on a verified address', () => {
        const parse = (reason: string) =>
            ConversionPlanVerifiedAddressSchema.safeParse({ ...verified(uuid(2)), reason }).success;
        expect([parse(''), parse('   '), parse('Seen')]).toEqual([false, false, true]);
    });
});

describe('currency (AC-18.18)', () => {
    const mixed = sourceOf([listing(1), listing(2, usd)]);

    it('blocks two currencies', () => {
        expect(found(mixed)).toEqual([
            {
                code: 'CONVERSION_CURRENCY_MISMATCH',
                listingIds: [uuid(1), uuid(2)],
                details: { listingIds: [uuid(1), uuid(2)] }
            }
        ]);
    });

    it('passes with a corrected price, which replaces the original one', () => {
        const plan: ConversionPlan = {
            ...planOf(mixed),
            priceCorrections: [
                {
                    listingId: uuid(2),
                    priceMinor: 5000,
                    currency: PriceCurrencyEnum.ARS,
                    reason: 'Asked'
                }
            ]
        };
        expect(found(mixed, plan)).toEqual([]);
    });

    it('takes a price with no currency as pesos, and a listing with no price as none', () => {
        const source = sourceOf([
            listing(1),
            listing(2, { price: { price: 10 } as never }),
            listing(3, { price: null, publicationStatus: 'DRAFT' })
        ]);
        expect(found(source)).toEqual([]);
    });

    it('counts the currency of a group of the plan', () => {
        const source = sourceOf([listing(1), listing(2)]);
        const plan = planOf(source);
        const groups = plan.groups.map((group, index) =>
            index === 1 ? { ...group, currency: PriceCurrencyEnum.USD } : group
        );
        expect(found(source, { ...plan, groups })[0]?.code).toBe('CONVERSION_CURRENCY_MISMATCH');
    });

    it('takes the one of a target that already has units', () => {
        const source = sourceOf([listing(1, { family: 'COMPLEX', ...(usd as object) })]);
        const [first] = found(source, planOf(sourceOf([listing(1)])));
        expect(first?.code).toBe('CONVERSION_CURRENCY_MISMATCH');
    });
});

describe('add-on, owner and group data (AC-18.13)', () => {
    it('blocks the add-on of an origin and not the one of the target', () => {
        const origin = sourceOf([listing(1), listing(2, { hasPaidAddon: true })]);
        const target = sourceOf([listing(1, { hasPaidAddon: true }), listing(2)]);
        expect(found(origin)).toEqual([
            {
                code: 'PAID_ADDON',
                listingIds: [uuid(2)],
                details: { reason: 'PAID_ADDON', listingIds: [uuid(2)] }
            }
        ]);
        expect(found(target)).toEqual([]);
    });

    it('blocks a listing of another owner without naming it', () => {
        const source = sourceOf([listing(1), listing(2, { ownerId: uuid(901) })]);
        expect(found(source)).toEqual([
            {
                code: 'MIXED_OWNERS',
                listingIds: [],
                details: { reason: 'MIXED_OWNERS', listingIds: [] }
            }
        ]);
    });

    it('blocks an incomplete group only when its listing is published', () => {
        const bare = { photos: [], price: null };
        const published = sourceOf([listing(1), listing(2, bare)]);
        const draft = sourceOf([listing(1), listing(2, { ...bare, publicationStatus: 'DRAFT' })]);
        expect(found(published)).toEqual([
            {
                code: 'GROUP_INCOMPLETE',
                listingIds: [uuid(2)],
                details: { reason: 'GROUP_INCOMPLETE', listingIds: [uuid(2)] }
            }
        ]);
        expect(found(draft)).toEqual([]);
    });
});

describe('state of the listings', () => {
    it.each([
        ['DELETED', { deletedAt: new Date() }],
        ['MODERATED', { publicationStatus: 'MODERATED' }],
        ['ARCHIVED', { publicationStatus: 'ARCHIVED' }]
    ] as const)('blocks a listing that is %s, origin or target', (code, state) => {
        const expected = (id: string) => [
            { code, listingIds: [id], details: { reason: code, listingIds: [id] } }
        ];
        expect(found(sourceOf([listing(1), listing(2, state as never)]))).toEqual(
            expected(uuid(2))
        );
        expect(found(sourceOf([listing(1, state as never), listing(2)]))).toEqual(
            expected(uuid(1))
        );
    });

    it('blocks an origin that already has units, not a target', () => {
        const origin = sourceOf([listing(1), listing(2, { family: 'HOTEL' })]);
        expect(found(origin)).toMatchObject([{ code: 'NOT_SINGLE', listingIds: [uuid(2)] }]);
        expect(found(sourceOf([listing(1, { family: 'HOTEL' }), listing(2)]))).toEqual([]);
    });
});

describe('order', () => {
    const source = sourceOf([
        listing(1),
        listing(2, {
            ...(usd as object),
            ...(at('Urquiza', '1') as object),
            hasPaidAddon: true
        }),
        listing(3, { photos: [photo(uuid(301))], price: null }),
        listing(4, { ownerId: uuid(901) }),
        listing(5, { deletedAt: new Date() }),
        listing(6, { publicationStatus: 'MODERATED' }),
        listing(7, { publicationStatus: 'ARCHIVED' }),
        listing(8, { family: 'HOTEL' })
    ]);

    it('is always the same, whatever order the listings were read in', () => {
        const plan = planOf(source);
        const codes = [
            'DELETED',
            'MODERATED',
            'ARCHIVED',
            'NOT_SINGLE',
            'CONVERSION_ADDRESS_MISMATCH',
            'CONVERSION_CURRENCY_MISMATCH',
            'PAID_ADDON',
            'MIXED_OWNERS',
            'GROUP_INCOMPLETE'
        ];
        const reversed = { ...source, listings: [...source.listings].reverse() };
        expect(found(source, plan).map(({ code }) => code)).toEqual(codes);
        expect(found(reversed, plan)).toEqual(found(source, plan));
    });

    it('refuses with the error of the first one', () => {
        expect(() => assertNoImpediments({ source, plan: planOf(source) })).toThrow(
            expect.objectContaining({
                code: ServiceErrorCode.CONVERSION_SOURCES_INVALID,
                details: { reason: 'DELETED', listingIds: [uuid(5)] }
            })
        );
    });
});
