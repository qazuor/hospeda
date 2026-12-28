/** What the receipt PDF says of a payment of a commercial agreement (HOS-3558). */

import type { ReceiptSnapshot } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { buildReceiptContent } from '../../../src/services/payment-receipt/receipt-content.js';
import { EMPTY_RECEIPT_DETAILS } from '../../../src/services/payment-receipt/receipt-details-read.js';
import type { OwnReceipt } from '../../../src/services/payment-receipt/receipt-read.js';

const receipt: OwnReceipt = {
    id: '11111111-1111-4111-8111-111111111111',
    receiptNumber: 42,
    issuedAt: new Date('2026-11-07T15:00:00.000Z'),
    payerName: 'María Ñandú',
    payerEmail: 'maria@example.com',
    amountMinor: 1530000,
    currency: 'ARS',
    // The payer has no plan nor vertical of its own, so nothing else names the payment.
    concept: { kind: 'PLAN', name: null }
};
const snapshot: ReceiptSnapshot = {
    schemaVersion: 1,
    amounts: null,
    plan: null,
    vertical: null,
    cycle: 'monthly',
    period: null
};
const agreement: ReceiptSnapshot['agreement'] = {
    tradeName: 'Costa Verde',
    lines: [
        { vertical: 'accommodation', planName: 'Cabañas a medida', complements: [] },
        {
            vertical: 'venue',
            planName: 'Salón a medida',
            complements: [
                { slug: 'fotos', name: 'Fotos', quantity: 2 },
                { slug: 'destacado', name: 'Destacado', quantity: 1 }
            ]
        },
        { vertical: 'mystery', planName: 'Otro', complements: [] }
    ]
};
const contentOf = (data: ReceiptSnapshot) =>
    buildReceiptContent({
        receipt: { ...receipt, snapshot: data },
        details: EMPTY_RECEIPT_DETAILS
    });

describe('buildReceiptContent for an agreement', () => {
    it('is titled with the trade name and lists what each line includes', () => {
        const { line } = contentOf({ ...snapshot, agreement });
        expect(line.title).toBe('Suscripción · Costa Verde');
        expect(line.subtitle).toBe('Ciclo mensual');
        expect(line.included).toEqual([
            'Alojamiento: Cabañas a medida',
            'Comer y salir: Salón a medida + Fotos x2 + Destacado',
            'Otro'
        ]);
    });

    it('without frozen lines it prints the ones read from the version, and never over a snapshot', () => {
        const other = { tradeName: 'Leído hoy', lines: agreement.lines.slice(0, 1) };
        const details = { ...EMPTY_RECEIPT_DETAILS, agreement: other };
        const read = buildReceiptContent({ receipt, details });
        expect(read.line.title).toBe('Suscripción · Leído hoy');
        expect(read.line.included).toEqual(['Alojamiento: Cabañas a medida']);
        const frozen = buildReceiptContent({
            receipt: { ...receipt, snapshot: { ...snapshot, agreement } },
            details
        });
        expect(frozen.line.title).toBe('Suscripción · Costa Verde');
        expect(frozen.line.included).toHaveLength(3);
    });

    it('any other receipt lists nothing', () => {
        const { line } = contentOf({ ...snapshot, vertical: 'venue' });
        expect(line.title).toBe('Suscripción · Comer y salir');
        expect(Object.keys(line)).not.toContain('included');
    });
});
