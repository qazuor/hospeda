import { describe, expect, it } from 'vitest';
import { EntityRefContextPartSchema, EntityRefSchema } from '../../src/common/entity-ref.schema.js';

const ID = '7a1f4c2e-3b5d-4e6f-8a9b-0c1d2e3f4a5b';
const known = {
    type: 'accommodation',
    id: ID,
    name: 'Cabaña Pepe',
    context: [{ kind: 'text', value: 'Concepción del Uruguay' }]
};

describe('EntityRefSchema (HOS-4574)', () => {
    it.each(['ok', 'deleted'] as const)('lets %s carry a name and a context', (status) => {
        expect(EntityRefSchema.safeParse({ ...known, status }).success).toBe(true);
    });

    it.each(['missing', 'forbidden'] as const)('refuses a name or a context on %s', (status) => {
        expect(EntityRefSchema.safeParse({ ...known, status }).success).toBe(false);
        expect(EntityRefSchema.safeParse({ ...known, name: null, status }).success).toBe(false);
        expect(
            EntityRefSchema.safeParse({ ...known, name: null, context: [], status }).success
        ).toBe(true);
    });

    it('has no status for a failed request: that is not a fact about the entity', () => {
        expect(EntityRefSchema.safeParse({ ...known, status: 'error' }).success).toBe(false);
    });

    it('refuses an unknown type and an empty name', () => {
        expect(EntityRefSchema.safeParse({ ...known, type: 'invoice', status: 'ok' }).success).toBe(
            false
        );
        expect(EntityRefSchema.safeParse({ ...known, name: '', status: 'ok' }).success).toBe(false);
    });

    it('tells an unrecorded amount from zero', () => {
        const payment = (amountMinor: number | null) => ({
            ...known,
            type: 'manualPayment',
            name: {
                kind: 'payment',
                amountMinor,
                currency: null,
                paidAt: '2026-12-03T15:00:00.000Z'
            },
            status: 'ok'
        });
        expect(EntityRefSchema.parse(payment(null)).name).toMatchObject({ amountMinor: null });
        expect(EntityRefSchema.parse(payment(0)).name).toMatchObject({ amountMinor: 0 });
    });

    it('refuses a context value outside its closed list', () => {
        expect(
            EntityRefContextPartSchema.safeParse({ kind: 'cycle', value: 'weekly' }).success
        ).toBe(false);
    });
});
