import { describe, expect, it } from 'vitest';
import {
    AccommodationPublishHttpBodySchema,
    OwnerUnitUsageSchema,
    UnitAddHttpBodySchema,
    UnitGroupCreateHttpBodySchema,
    UnitGroupInputSchema,
    UnitGroupOrderHttpSchema,
    UnitGroupPatchHttpBodySchema,
    UnitGroupUpdateSchema,
    UnitNounHttpBodySchema,
    UnitStatsQuerySchema,
    UnitVisibilityHttpBodySchema
} from '../../../src/entities/accommodation-unit/index.js';

const AMENITY = '11111111-1111-4111-8111-111111111111';
const messagesOf = (schema: typeof UnitGroupCreateHttpBodySchema, body: object) =>
    schema.safeParse(body).error?.issues.map(({ message }) => message);

describe('unit group bodies', () => {
    it('a parsed creation is still a valid input of the service, with the price in pesos', () => {
        const { amenityIds, ...data } = UnitGroupCreateHttpBodySchema.parse({
            name: ' Para 4 ',
            unitCount: 6,
            price: 19.99,
            amenityIds: [AMENITY]
        });

        expect(amenityIds).toEqual([AMENITY]);
        expect(data.price).toBe(19.99);
        expect(UnitGroupInputSchema.parse(data)).toMatchObject({
            name: 'Para 4',
            priceMinor: 1999,
            saleMode: 'UNIT'
        });
    });

    it('a parsed edit adds nothing the owner did not send', () => {
        const parsed = UnitGroupPatchHttpBodySchema.parse({ version: 3, price: null });

        expect(parsed).toEqual({ version: 3, price: null });
        expect(UnitGroupUpdateSchema.parse(parsed)).toEqual({ version: 3, priceMinor: null });
    });

    it.each([
        [{ price: 0 }, 'price.positive'],
        [{ price: -1 }, 'price.positive'],
        [{ price: 10.999 }, 'price.decimals'],
        [{ price: 1e14 }, 'price.max'],
        [{ price: '10' }, 'price.invalid'],
        [{ capacity: 0 }, 'capacity.min'],
        [{ capacity: 101 }, 'capacity.max'],
        [{ capacity: 1.5 }, 'capacity.invalid'],
        [{ bathroomKind: 'SHARED', bathrooms: 1 }, 'bathrooms.shared'],
        [{ beds: [{ kind: 'HAMMOCK', count: 1 }] }, 'beds.kind'],
        [{ beds: [{ kind: 'SINGLE', count: 0 }] }, 'beds.count'],
        [{ amenityIds: ['pileta'] }, 'amenityIds.invalid'],
        [{ name: '  ' }, 'name.min']
    ])('refuses %j with the key of the field', (change, key) => {
        expect(
            messagesOf(UnitGroupCreateHttpBodySchema, { name: 'Para 4', unitCount: 1, ...change })
        ).toEqual([`zodError.accommodationUnitGroup.${key}`]);
    });

    it('refuses a field nobody declared, and an edit without its version', () => {
        expect(
            UnitGroupCreateHttpBodySchema.safeParse({
                name: 'A',
                unitCount: 1,
                status: 'PUBLISHED'
            }).success
        ).toBe(false);
        expect(UnitGroupPatchHttpBodySchema.safeParse({ name: 'A' }).error?.issues).toMatchObject([
            { message: 'zodError.accommodationUnitGroup.version.invalid' }
        ]);
    });
});

describe('the other bodies', () => {
    it('refuse a word that is not in the list, a bad id and too many units', () => {
        expect(UnitNounHttpBodySchema.safeParse({ unitNoun: 'TENT' }).error?.issues).toMatchObject([
            { message: 'zodError.accommodationUnit.noun.invalid' }
        ]);
        expect(UnitGroupOrderHttpSchema.safeParse({ groupIds: ['x'] }).error?.issues).toMatchObject(
            [{ message: 'zodError.accommodationUnitGroup.groupIds.invalid' }]
        );
        for (const [count, key] of [
            [0, 'min'],
            [51, 'max'],
            [1.5, 'invalid']
        ] as const) {
            expect(UnitAddHttpBodySchema.safeParse({ count }).error?.issues).toMatchObject([
                { message: `zodError.accommodationUnit.count.${key}` }
            ]);
        }
    });

    it('the usage has no maximum with null, and is of a unit limit', () => {
        const usage = { limitKey: 'max_complex_units', published: 3, max: null };
        expect(OwnerUnitUsageSchema.safeParse(usage).success).toBe(true);
        expect(
            OwnerUnitUsageSchema.safeParse({ ...usage, limitKey: 'max_accommodations' }).success
        ).toBe(false);
    });
});

describe('choosing units', () => {
    const LOWER = 'aaaaaaaa-1111-4111-8111-111111111111';
    const TOO_MANY = Array.from({ length: 301 }, () => crypto.randomUUID());
    const keysOf = (result: { error?: { issues: readonly { message: string }[] } }) =>
        result.error?.issues.map(({ message }) => message.split('.').at(-1));

    it('publishing takes no units, or some in lower case', () => {
        expect(AccommodationPublishHttpBodySchema.parse({})).toEqual({});
        expect(
            AccommodationPublishHttpBodySchema.parse({ unitIds: [LOWER.toUpperCase()] })
        ).toEqual({ unitIds: [LOWER] });
    });

    it.each([
        [[], 'min'],
        [['x'], 'invalid'],
        ['x', 'invalid'],
        [[LOWER, LOWER.toUpperCase()], 'repeated'],
        [TOO_MANY, 'max']
    ])('refuses the units of a publication: %#', (unitIds, key) => {
        expect(keysOf(AccommodationPublishHttpBodySchema.safeParse({ unitIds }))).toEqual([key]);
    });

    it.each([
        [{ publish: [], hide: [] }, 'min'],
        [{ publish: [LOWER], hide: [LOWER.toUpperCase()] }, 'repeated'],
        [{ publish: [], hide: [LOWER, LOWER] }, 'repeated'],
        [{ publish: [] }, 'invalid']
    ])('refuses a change of visibility: %#', (body, key) => {
        expect(keysOf(UnitVisibilityHttpBodySchema.safeParse(body))).toEqual([key]);
    });
});

describe('the period of the statistics by group (HOS-4123)', () => {
    it.each([[{}], [{ days: '30' }], [{ days: 30 }]])('is 30 days: %j', (query) => {
        expect(UnitStatsQuerySchema.parse(query)).toEqual({ days: 30 });
    });

    it.each(['7', '29', '31', '30.5', '', 'month'])('refuses %j', (days) => {
        expect(UnitStatsQuerySchema.safeParse({ days }).success).toBe(false);
    });
});
