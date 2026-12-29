/**
 * HOS-55 U3.10: what an edit of a complex or hotel does with the fields that come from its units.
 */
import { type AccommodationFamily, ServiceErrorCode } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    type DerivedFieldsListing,
    dropDerivedFields
} from '../../../src/services/accommodation-unit/derived-fields-guard';

const ID = '33333333-3333-4333-8333-333333333333';

const listing = (values: Partial<DerivedFieldsListing> = {}): DerivedFieldsListing => ({
    id: ID,
    family: 'COMPLEX',
    price: { price: 50_000.5, currency: 'USD' },
    extraInfo: { capacity: 4, bedrooms: 2, bathrooms: 0, beds: 3, smart: true },
    ...values
});

const run = (
    change: Record<string, unknown>,
    stored: Partial<DerivedFieldsListing> = {},
    isCurrencyDefaulted?: boolean
) => dropDerivedFields({ stored: listing(stored), change, isCurrencyDefaulted });

const refusedFields = (result: ReturnType<typeof run>) =>
    (result.error?.details as { fields: string[] } | undefined)?.fields;

describe('dropDerivedFields', () => {
    it.each<AccommodationFamily>([
        'COMPLEX',
        'HOTEL'
    ])('AC-20.2: a %s that gets its own values back drops them and keeps the rest', (family) => {
        const { change, error } = run(
            {
                description: 'new',
                price: { price: 50_000.5, currency: 'USD' },
                extraInfo: { capacity: 4, bedrooms: 2, bathrooms: 0, beds: 3 }
            },
            { family }
        );

        expect(error).toBeUndefined();
        expect(change).toStrictEqual({
            description: 'new',
            price: undefined,
            extraInfo: undefined
        });
    });

    it.each([
        ['price', { price: { price: 50_000, currency: 'USD' } }],
        ['price', { price: { currency: 'ARS' } }],
        ['price', { price: null }],
        ['price', { price: { price: 50_000.5, additionalFees: { cleaning: { price: 1 } } } }],
        ['extraInfo.capacity', { extraInfo: { capacity: 5 } }],
        ['extraInfo.bedrooms', { extraInfo: { bedrooms: 1 } }],
        ['extraInfo.bathrooms', { extraInfo: { bathrooms: 1 } }],
        ['extraInfo.beds', { extraInfo: { beds: 4 } }],
        ['extraInfo.capacity', { extraInfo: { capacity: null } }]
    ])('AC-20.1: another value of %s refuses the edit (%j)', (field, change) => {
        const result = run({ description: 'new', ...change });

        expect(result.change).toBeUndefined();
        expect(result.error).toMatchObject({
            code: ServiceErrorCode.DERIVED_FROM_UNITS,
            reason: ServiceErrorCode.DERIVED_FROM_UNITS,
            details: {
                fields: [field],
                editPath: `/mi-cuenta/propiedades/${ID}/editar/unidades`
            }
        });
    });

    it('names every field that is different, and only those', () => {
        const result = run({
            price: { price: 1 },
            extraInfo: { capacity: 9, bedrooms: 2, beds: 9 }
        });

        expect(refusedFields(result)).toEqual(['price', 'extraInfo.capacity', 'extraInfo.beds']);
    });

    it('refuses a value for what the units do not have yet', () => {
        const none = { price: null, extraInfo: null };

        expect(refusedFields(run({ price: { price: 1 }, extraInfo: { beds: 1 } }, none))).toEqual([
            'price',
            'extraInfo.beds'
        ]);
        expect(run({ price: null, extraInfo: { beds: null } }, none).change).toStrictEqual({
            price: undefined,
            extraInfo: undefined
        });
    });

    it('clearing the whole extraInfo is a change of every value the units gave', () => {
        expect(refusedFields(run({ extraInfo: null }))).toEqual([
            'extraInfo.capacity',
            'extraInfo.bedrooms',
            'extraInfo.bathrooms',
            'extraInfo.beds'
        ]);
    });

    it('keeps the keys of extraInfo that do not come from the units', () => {
        const { change } = run({ extraInfo: { capacity: 4, smart: false } });

        expect(change).toStrictEqual({ extraInfo: { smart: false } });
    });

    it('does not compare a key that was not sent', () => {
        const { change, error } = run({
            price: { price: undefined, currency: 'USD' },
            extraInfo: { capacity: undefined }
        });

        expect(error).toBeUndefined();
        expect(change).toStrictEqual({ price: undefined, extraInfo: undefined });
    });

    it('does not compare a currency the server filled in', () => {
        const change = { price: { price: 50_000.5, currency: 'ARS' } };

        expect(run(change, {}, true).change).toStrictEqual({ price: undefined });
        expect(refusedFields(run(change, {}, false))).toEqual(['price']);
    });

    it('lets the length of the stay through: it belongs to the owner', () => {
        const change = { policies: { minNights: 2, maxNights: 20 } };

        expect(run(change).change).toBe(change);
    });

    it('returns the edit of a common listing untouched', () => {
        const change = { price: { price: 1 }, extraInfo: { capacity: 9 } };

        expect(run(change, { family: 'SINGLE' }).change).toBe(change);
    });
});
