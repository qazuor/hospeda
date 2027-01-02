import { describe, expect, it } from 'vitest';
import {
    cycleLabel,
    planLabel,
    resolvePlanChangePreview
} from '@/features/billing-plan-change/plan-change-preview';

describe('plan change preview', () => {
    const date = '2026-12-01T00:00:00.000Z';

    it.each([
        ['PERIOD_END', 'AT_CYCLE_END', date],
        ['IMMEDIATE', 'NEEDS_CHECKOUT', null],
        [null, 'NEEDS_CHECKOUT', null]
    ] as const)('uses the server timing %s as %s', (timing, mode, shown) => {
        expect(resolvePlanChangePreview({ timing, nextChargeAt: date })).toEqual({
            mode,
            date: shown
        });
    });

    it('uses the raw name when a plan translation is missing', () => {
        expect(
            planLabel({
                slug: 'unknown-plan',
                name: 'Internal name',
                t: (key) => `[MISSING: ${key}]`
            })
        ).toBe('Internal name');
    });

    it('translates cycle labels', () => {
        expect(
            cycleLabel({
                cycle: 'monthly',
                t: (key) => (key.endsWith('.monthly') ? 'Mensual' : key)
            })
        ).toBe('Mensual');
    });
});
