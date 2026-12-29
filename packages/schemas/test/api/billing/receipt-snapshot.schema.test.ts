import { describe, expect, it } from 'vitest';
import { ReceiptSnapshotSchema } from '../../../src/api/billing/receipt-snapshot.schema.js';

const valid = {
    schemaVersion: 1,
    amounts: {
        currency: 'ARS',
        subtotalMinor: 250_000,
        discounts: [
            { code: 'VEINTE', discountKind: 'PERCENTAGE', value: 20, amountMinor: 50_000 },
            { code: 'MIL', discountKind: 'FIXED', value: 100_000, amountMinor: 100_000 }
        ],
        totalMinor: 100_000,
        totalSource: 'CHARGED'
    },
    plan: {
        planVersionId: '7b0f7c2e-8f63-4a6e-9d43-6a3c1f1d2b10',
        slug: 'basico',
        name: 'Básico'
    },
    vertical: 'accommodation',
    cycle: 'monthly',
    period: { start: '2026-11-01T03:00:00.000Z', end: '2026-12-01T03:00:00.000Z' }
} as const;

describe('HOS-2687 ReceiptSnapshotSchema', () => {
    it('accepts a full snapshot', () => {
        expect(ReceiptSnapshotSchema.safeParse(valid).success).toBe(true);
    });

    it('accepts a snapshot that could prove nothing but its version', () => {
        const result = ReceiptSnapshotSchema.safeParse({
            schemaVersion: 1,
            amounts: null,
            plan: null,
            vertical: null,
            cycle: null,
            period: null
        });
        expect(result.success).toBe(true);
    });

    it('rejects discounts that do not add up exactly to subtotal minus total', () => {
        const result = ReceiptSnapshotSchema.safeParse({
            ...valid,
            amounts: { ...valid.amounts, totalMinor: 100_001 }
        });
        expect(result.success).toBe(false);
    });

    it('rejects a fractional amount, an unknown cycle and a backwards period', () => {
        expect(
            ReceiptSnapshotSchema.safeParse({
                ...valid,
                amounts: { ...valid.amounts, subtotalMinor: 250_000.5 }
            }).success
        ).toBe(false);
        expect(ReceiptSnapshotSchema.safeParse({ ...valid, cycle: 'weekly' }).success).toBe(false);
        expect(
            ReceiptSnapshotSchema.safeParse({
                ...valid,
                period: { start: valid.period.end, end: valid.period.start }
            }).success
        ).toBe(false);
    });

    describe('HOS-3558 the agreement a payment was made on', () => {
        const agreement = {
            tradeName: 'Costa Verde',
            lines: [
                {
                    vertical: 'venue',
                    planName: 'Salón a medida',
                    complements: [{ slug: 'fotos', name: 'Fotos', quantity: 2 }]
                },
                { vertical: 'accommodation', planName: 'Cabañas a medida', complements: [] }
            ]
        };
        const ofAgreement = { ...valid, plan: null, vertical: null, agreement };

        it('keeps the trade name and every line', () => {
            expect(ReceiptSnapshotSchema.parse(ofAgreement).agreement).toEqual(agreement);
        });

        it('a snapshot stored before it parses unchanged, without the key', () => {
            expect(ReceiptSnapshotSchema.parse(valid)).toEqual(valid);
            expect(Object.keys(ReceiptSnapshotSchema.parse(valid))).not.toContain('agreement');
        });

        it.each([
            ['no line', { ...agreement, lines: [] }],
            ['an empty trade name', { ...agreement, tradeName: '' }],
            [
                'a complement without quantity',
                {
                    ...agreement,
                    lines: [
                        {
                            ...agreement.lines[0],
                            complements: [{ slug: 'fotos', name: 'Fotos', quantity: 0 }]
                        }
                    ]
                }
            ]
        ])('rejects %s', (_name, broken) => {
            expect(
                ReceiptSnapshotSchema.safeParse({ ...ofAgreement, agreement: broken }).success
            ).toBe(false);
        });
    });
});
