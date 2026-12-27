import { describe, expect, it } from 'vitest';
import {
    pesosToMinor,
    UNIT_GROUP_MAX_PRICE_MINOR,
    UnitGroupInputSchema,
    UnitGroupUpdateSchema
} from '../../../src/entities/accommodation-unit/unit-group.schema.js';

const baseGroup = () => ({
    name: 'Cabaña para 4',
    unitCount: 6
});

describe('UnitGroupInputSchema', () => {
    describe('price', () => {
        it('rejects zero, negatives and more than two decimals', () => {
            for (const price of [0, -1, 10.999]) {
                const result = UnitGroupInputSchema.safeParse({ ...baseGroup(), price });
                expect(result.success, `price ${price} should be rejected`).toBe(false);
            }
        });

        it('accepts valid pesos and carries the exact centavos', () => {
            const cases = [
                [0.01, 1],
                [19.99, 1999],
                [15000, 1500000]
            ] as const;
            for (const [price, expectedMinor] of cases) {
                const result = UnitGroupInputSchema.safeParse({ ...baseGroup(), price });
                expect(result.success, `price ${price} should be accepted`).toBe(true);
                if (result.success) {
                    expect(result.data.priceMinor).toBe(expectedMinor);
                }
            }
        });

        it('converts pesos to the exact integer centavos despite the float product', () => {
            expect(pesosToMinor(19.99)).toBe(1999);
            expect(pesosToMinor(0.01)).toBe(1);
            expect(pesosToMinor(15000)).toBe(1500000);
        });

        it('rejects a price whose centavos would not fit a Postgres integer', () => {
            const justOverMax = UNIT_GROUP_MAX_PRICE_MINOR / 100 + 0.01;
            const result = UnitGroupInputSchema.safeParse({ ...baseGroup(), price: justOverMax });
            expect(result.success).toBe(false);
        });

        it('rejects huge prices without throwing', () => {
            for (const price of [1e14, 1e300]) {
                const result = UnitGroupInputSchema.safeParse({ ...baseGroup(), price });
                expect(result.success, `price ${price} should be rejected`).toBe(false);
            }
        });
    });

    describe('capacity', () => {
        it('rejects 0, 101 and 1.5', () => {
            for (const capacity of [0, 101, 1.5]) {
                const result = UnitGroupInputSchema.safeParse({ ...baseGroup(), capacity });
                expect(result.success, `capacity ${capacity} should be rejected`).toBe(false);
            }
        });

        it('accepts 1 and 100', () => {
            for (const capacity of [1, 100]) {
                const result = UnitGroupInputSchema.safeParse({ ...baseGroup(), capacity });
                expect(result.success, `capacity ${capacity} should be accepted`).toBe(true);
            }
        });
    });

    describe('unitCount', () => {
        it('rejects 0, 51 and 1.5', () => {
            for (const unitCount of [0, 51, 1.5]) {
                const result = UnitGroupInputSchema.safeParse({ name: 'Cabaña', unitCount });
                expect(result.success, `unitCount ${unitCount} should be rejected`).toBe(false);
            }
        });

        it('accepts 1 and 50', () => {
            for (const unitCount of [1, 50]) {
                const result = UnitGroupInputSchema.safeParse({ name: 'Cabaña', unitCount });
                expect(result.success, `unitCount ${unitCount} should be accepted`).toBe(true);
            }
        });
    });

    describe('areaM2', () => {
        it('rejects a surface above the smallint maximum', () => {
            const result = UnitGroupInputSchema.safeParse({ ...baseGroup(), areaM2: 40_000 });
            expect(result.success).toBe(false);
        });

        it('accepts the smallint maximum', () => {
            const result = UnitGroupInputSchema.safeParse({ ...baseGroup(), areaM2: 32_767 });
            expect(result.success).toBe(true);
        });
    });

    describe('bathroom', () => {
        it('rejects a shared bathroom together with own bathrooms', () => {
            const result = UnitGroupInputSchema.safeParse({
                ...baseGroup(),
                bathroomKind: 'SHARED',
                bathrooms: 1
            });
            expect(result.success).toBe(false);
        });

        it('accepts a shared bathroom with zero own bathrooms', () => {
            const result = UnitGroupInputSchema.safeParse({
                ...baseGroup(),
                bathroomKind: 'SHARED',
                bathrooms: 0
            });
            expect(result.success).toBe(true);
        });
    });

    describe('name', () => {
        it('rejects a name made only of spaces', () => {
            const result = UnitGroupInputSchema.safeParse({ ...baseGroup(), name: '   ' });
            expect(result.success).toBe(false);
        });
    });

    describe('unknown fields', () => {
        it('rejects unknown fields', () => {
            const result = UnitGroupInputSchema.safeParse({ ...baseGroup(), surprise: true });
            expect(result.success).toBe(false);
        });
    });
});

describe('UnitGroupUpdateSchema', () => {
    it('accepts an empty PATCH with only a version and fills no defaults', () => {
        const result = UnitGroupUpdateSchema.safeParse({ version: 2 });
        expect(result.success).toBe(true);
        if (result.success) {
            expect(result.data).toEqual({ version: 2 });
        }
    });

    it('rejects a PATCH without a version', () => {
        const result = UnitGroupUpdateSchema.safeParse({ name: 'Cabaña' });
        expect(result.success).toBe(false);
    });

    it('rejects unitCount, which is create-only', () => {
        const result = UnitGroupUpdateSchema.safeParse({ version: 2, unitCount: 3 });
        expect(result.success).toBe(false);
    });

    it('carries priceMinor only when price is present', () => {
        const withPrice = UnitGroupUpdateSchema.safeParse({ version: 2, price: 19.99 });
        expect(withPrice.success).toBe(true);
        if (withPrice.success) {
            expect(withPrice.data.priceMinor).toBe(1999);
        }

        const withoutPrice = UnitGroupUpdateSchema.safeParse({ version: 2, name: 'Cabaña' });
        expect(withoutPrice.success).toBe(true);
        if (withoutPrice.success) {
            expect(withoutPrice.data.priceMinor).toBeUndefined();
        }
    });

    it('rejects huge prices without throwing', () => {
        const result = UnitGroupUpdateSchema.safeParse({ version: 2, price: 1e300 });
        expect(result.success).toBe(false);
    });

    it('rejects a shared bathroom together with own bathrooms', () => {
        const result = UnitGroupUpdateSchema.safeParse({
            version: 2,
            bathroomKind: 'SHARED',
            bathrooms: 1
        });
        expect(result.success).toBe(false);
    });

    it('rejects a shared bathroom with a null bathrooms field', () => {
        const result = UnitGroupUpdateSchema.safeParse({
            version: 2,
            bathroomKind: 'SHARED',
            bathrooms: null
        });
        expect(result.success).toBe(false);
    });

    describe('null clears nullable columns', () => {
        it('carries null as priceMinor when price is null', () => {
            const result = UnitGroupUpdateSchema.safeParse({ version: 2, price: null });
            expect(result.success).toBe(true);
            if (result.success) {
                expect(result.data.priceMinor).toBeNull();
            }
        });

        it('keeps a null through for each nullable field', () => {
            const result = UnitGroupUpdateSchema.safeParse({
                version: 2,
                description: null,
                capacity: null,
                bedrooms: null,
                bathrooms: null,
                areaM2: null
            });
            expect(result.success).toBe(true);
            if (result.success) {
                expect(result.data.description).toBeNull();
                expect(result.data.capacity).toBeNull();
                expect(result.data.bedrooms).toBeNull();
                expect(result.data.bathrooms).toBeNull();
                expect(result.data.areaM2).toBeNull();
            }
        });

        it('leaves an absent field as undefined, not null', () => {
            const result = UnitGroupUpdateSchema.safeParse({ version: 2, name: 'Cabaña' });
            expect(result.success).toBe(true);
            if (result.success) {
                expect(result.data.description).toBeUndefined();
                expect(result.data.capacity).toBeUndefined();
                expect(result.data.priceMinor).toBeUndefined();
            }
        });
    });

    describe('rejects null on NOT NULL columns', () => {
        it('rejects null for name, saleMode, currency, bathroomKind and beds', () => {
            for (const field of [
                { name: null },
                { saleMode: null },
                { currency: null },
                { bathroomKind: null },
                { beds: null }
            ]) {
                const result = UnitGroupUpdateSchema.safeParse({ version: 2, ...field });
                expect(result.success, `field ${JSON.stringify(field)} should reject null`).toBe(
                    false
                );
            }
        });
    });
});
