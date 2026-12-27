import { describe, expect, it } from 'vitest';
import {
    UnitCountSchema,
    UnitInputSchema,
    UnitNameSchema,
    UnitUpdateSchema
} from '../../../src/entities/accommodation-unit/unit.schema.js';

describe('UnitInputSchema', () => {
    it('accepts a name and defaults outOfService to false', () => {
        const result = UnitInputSchema.safeParse({ name: 'Cabaña 1' });
        expect(result.success).toBe(true);
        if (result.success) {
            expect(result.data).toEqual({ name: 'Cabaña 1', outOfService: false });
        }
    });

    it('rejects a status supplied by the owner', () => {
        const result = UnitInputSchema.safeParse({ name: 'Cabaña 1', status: 'PUBLISHED' });
        expect(result.success).toBe(false);
    });

    it('rejects an 8000-character name', () => {
        const result = UnitInputSchema.safeParse({ name: 'x'.repeat(8000) });
        expect(result.success).toBe(false);
    });

    it('rejects a name made only of spaces', () => {
        const result = UnitInputSchema.safeParse({ name: '   ' });
        expect(result.success).toBe(false);
    });
});

describe('UnitUpdateSchema', () => {
    it('fills nothing in: renaming does not put a unit back in service', () => {
        expect(UnitUpdateSchema.parse({ name: ' Cabaña 1 ' })).toEqual({ name: 'Cabaña 1' });
        expect(UnitUpdateSchema.parse({})).toEqual({});
    });

    it('rejects a status and an empty name', () => {
        expect(UnitUpdateSchema.safeParse({ status: 'PUBLISHED' }).success).toBe(false);
        expect(UnitUpdateSchema.safeParse({ name: ' ' }).success).toBe(false);
    });
});

describe('UnitNameSchema', () => {
    it('rejects a name longer than 60 characters', () => {
        expect(UnitNameSchema.safeParse('x'.repeat(61)).success).toBe(false);
    });
});

describe('UnitCountSchema', () => {
    it('rejects 0, 51 and 1.5', () => {
        for (const unitCount of [0, 51, 1.5]) {
            expect(UnitCountSchema.safeParse(unitCount).success, `${unitCount}`).toBe(false);
        }
    });

    it('accepts 1 and 50', () => {
        for (const unitCount of [1, 50]) {
            expect(UnitCountSchema.safeParse(unitCount).success, `${unitCount}`).toBe(true);
        }
    });
});
