/**
 * @file plan-comparison-departure-limit-row.test.ts
 * @description HOS-1040. Pins the experience comparison row that shows the departures cap
 * (`max_experience_departures`): it is reachable through the experience groups, it reads the
 * departures limit key and nothing else, and its cells render absent / N / unlimited the same
 * way every other limit row does.
 */

import { LimitKeyEnum, UNLIMITED_LIMIT_VALUE } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    EXPERIENCE_GROUPS,
    type PlanCellSource,
    resolveRowCells
} from '@/components/billing/plan-comparison-rows';

const row = EXPERIENCE_GROUPS.flatMap((group) => group.rows).find(
    (candidate) => candidate.id === 'experienceDepartureLimit'
);

function planWith({ limits }: { readonly limits: Record<string, number> }): PlanCellSource {
    return { entitlements: [], limits } as unknown as PlanCellSource;
}

describe('HOS-1040 — the departures cap comparison row', () => {
    it('is found through the experience groups and reads the departures limit key', () => {
        expect(row).toBeDefined();
        expect(row?.cell).toEqual({
            kind: 'limit',
            key: LimitKeyEnum.MAX_EXPERIENCE_DEPARTURES,
            addonOffered: true
        });
    });

    it.each([
        ['the limit key is absent', {}, 'no'],
        ['the cap is 5', { [LimitKeyEnum.MAX_EXPERIENCE_DEPARTURES]: 5 }, 5],
        ['the cap is 12', { [LimitKeyEnum.MAX_EXPERIENCE_DEPARTURES]: 12 }, 12],
        [
            'the cap is the unlimited sentinel',
            { [LimitKeyEnum.MAX_EXPERIENCE_DEPARTURES]: UNLIMITED_LIMIT_VALUE },
            'unlimited'
        ]
    ] as const)('renders the cell when %s', (_label, limits, expected) => {
        if (!row) throw new Error('Row experienceDepartureLimit not found');

        const [cell] = resolveRowCells({ cell: row.cell, plans: [planWith({ limits })] });

        expect(cell).toBe(expected);
    });

    it('ignores a cap granted under another limit key', () => {
        if (!row) throw new Error('Row experienceDepartureLimit not found');

        const [cell] = resolveRowCells({
            cell: row.cell,
            plans: [planWith({ limits: { [LimitKeyEnum.MAX_EXPERIENCES]: 5 } })]
        });

        expect(cell).toBe('no');
    });
});
