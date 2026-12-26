import { describe, expect, it } from 'vitest';
import { CommonAreaInputSchema } from '../../../src/entities/accommodation-unit/common-area.schema.js';

describe('CommonAreaInputSchema', () => {
    const baseArea = () => ({ kind: 'POOL', name: 'Pileta' });

    it('accepts a minimal area and defaults isPaidExtra to false', () => {
        const result = CommonAreaInputSchema.safeParse(baseArea());
        expect(result.success).toBe(true);
        if (result.success) {
            expect(result.data).toEqual({ kind: 'POOL', name: 'Pileta', isPaidExtra: false });
        }
    });

    it('rejects an 8000-character name', () => {
        const result = CommonAreaInputSchema.safeParse({
            ...baseArea(),
            name: 'x'.repeat(8000)
        });
        expect(result.success).toBe(false);
    });

    it('rejects a name made only of spaces', () => {
        const result = CommonAreaInputSchema.safeParse({ ...baseArea(), name: '   ' });
        expect(result.success).toBe(false);
    });

    it('rejects a description over 500 characters', () => {
        const result = CommonAreaInputSchema.safeParse({
            ...baseArea(),
            description: 'x'.repeat(501)
        });
        expect(result.success).toBe(false);
    });

    it('rejects a schedule over 120 characters', () => {
        const result = CommonAreaInputSchema.safeParse({
            ...baseArea(),
            schedule: 'x'.repeat(121)
        });
        expect(result.success).toBe(false);
    });

    it('rejects an unknown kind', () => {
        const result = CommonAreaInputSchema.safeParse({ kind: 'SAUNA', name: 'Sauna' });
        expect(result.success).toBe(false);
    });

    it('rejects unknown fields', () => {
        const result = CommonAreaInputSchema.safeParse({ ...baseArea(), surprise: true });
        expect(result.success).toBe(false);
    });
});
