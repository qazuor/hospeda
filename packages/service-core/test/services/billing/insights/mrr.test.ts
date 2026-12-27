import { describe, expect, it } from 'vitest';
import { computeMrr, type RecurringLine } from '../../../../src/services/billing/insights/mrr.js';

const line = (amountMinor: number, everyMonths: RecurringLine['everyMonths']): RecurringLine => ({
    amountMinor,
    everyMonths
});

describe('computeMrr', () => {
    it('AC-F7a-7.1: brings the four cycles to a month', () => {
        const lines = [
            line(1_000_000, 1),
            line(3_000_000, 3),
            line(6_000_000, 6),
            line(12_000_000, 12)
        ];

        expect(computeMrr(lines)).toEqual({ mrrMinor: 4_000_000, annualRunRateMinor: 48_000_000 });
    });

    it('AC-F7a-7.2: adds first and rounds once', () => {
        const annual = line(10_000_000, 12);

        expect(computeMrr([annual, annual, annual]).mrrMinor).toBe(2_500_000);
        expect(computeMrr([annual]).mrrMinor).toBe(833_333);
    });

    it('rounds to the nearest centavo', () => {
        expect(computeMrr([line(5, 12)]).mrrMinor).toBe(0);
        expect(computeMrr([line(6, 12)]).mrrMinor).toBe(1);
        expect(computeMrr([line(7, 12)]).mrrMinor).toBe(1);
    });

    it('is zero without lines', () => {
        expect(computeMrr([])).toEqual({ mrrMinor: 0, annualRunRateMinor: 0 });
    });
});
