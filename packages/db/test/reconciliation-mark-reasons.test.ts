import { describe, expect, it } from 'vitest';
import {
    RECONCILIATION_MARK_REASON_CATALOG as catalog,
    RECONCILIATION_MARK_REASONS as reasons
} from '../src/schemas/vertical/reconciliation-mark-reasons.ts';

describe('TEST:B3:16 — closed reason catalog', () => {
    it('has exactly 29 ordered reasons with contiguous MOT numbers', () => {
        expect(reasons).toHaveLength(29);
        expect(Object.keys(catalog)).toEqual([...reasons]);
        expect(reasons.map((reason) => catalog[reason].number)).toEqual(
            Array.from({ length: 29 }, (_, index) => index + 1)
        );
    });

    it('marks exactly the ten refund confirmations', () => {
        expect(
            reasons
                .filter((reason) => catalog[reason].refundConfirmation)
                .map((reason) => catalog[reason].number)
        ).toEqual([1, 2, 3, 7, 12, 15, 20, 23, 24, 26]);
    });

    it('uses the correct defaults and split complement reasons', () => {
        expect(reasons[13]).toBe('COMPLEMENTO_CON_PERIODO_COBRADO_POR_OTRA_CAUSA');
        expect(reasons[14]).toBe('COMPLEMENTO_CON_PERIODO_COBRADO_POR_REVOCACION');
        expect(reasons[22]).toBe('ORDEN_PAGADA_SIN_INSTANCIA');
        expect(reasons[23]).toBe('IMPORTE_COBRADO_DE_MAS');
        expect(catalog[reasons[13]].defaultProposal).toBe('NO_REFUND');
        expect(catalog[reasons[13]].refundConfirmation).toBe(false);
        expect(catalog[reasons[14]].defaultProposal).toBe('REFUND');
        expect(catalog[reasons[14]].refundConfirmation).toBe(true);
        expect(catalog[reasons[23]].defaultProposal).toBe('REFUND_DIFFERENCE');
        expect(catalog[reasons[3]].defaultProposal).toBe('NONE');
        expect(
            reasons.reduce<Record<string, number>>((counts, reason) => {
                const proposal = catalog[reason].defaultProposal;
                counts[proposal] = (counts[proposal] ?? 0) + 1;
                return counts;
            }, {})
        ).toEqual({ REFUND: 9, NONE: 18, NO_REFUND: 1, REFUND_DIFFERENCE: 1 });
    });
    it.each([
        ['AC-6.4', 25, 'HIJA_DE_ACUERDO_DESALINEADA'],
        ['AC-6.17', 28, 'ADDON_SOBRE_HIJA_DE_ACUERDO'],
        ['AC-6.18', 29, 'VIP_TURISTA_DUPLICADO_POR_ACUERDO']
    ] as const)('%s: registers MOT:%i with its exact reason', (_ac, number, reason) => {
        expect(reasons[number - 1]).toBe(reason);
        expect(catalog[reason]).toEqual({
            number,
            refundConfirmation: false,
            defaultProposal: 'NONE'
        });
    });
});
