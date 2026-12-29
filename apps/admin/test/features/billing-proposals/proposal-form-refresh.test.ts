import { type CommercialProposalOptions, VerticalEnum } from '@repo/schemas';
import { expect, it } from 'vitest';
import {
    createUnselectedLine,
    isProposalLineAdjusted
} from '@/features/billing-proposals/lib/proposal-form-line';
import { refreshLineFromCatalog } from '@/features/billing-proposals/lib/proposal-form-refresh';

const base = {
    planId: 'plan',
    entitlements: [{ key: 'quota', quota: 10 }],
    limits: [
        { key: 'zero', value: 10 },
        { key: 'blank', value: 10 },
        { key: 'untouched', value: 10 }
    ],
    complements: []
};
const options: CommercialProposalOptions = {
    verticals: [
        {
            vertical: VerticalEnum.PARTNER,
            entitlements: [],
            limits: [],
            complements: [],
            plans: [
                {
                    planId: 'plan',
                    planVersionId: 'new',
                    name: 'Plan',
                    inheritsTouristVip: false,
                    entitlements: [{ key: 'quota', quota: 20 }],
                    limits: base.limits.map((entry) => ({ ...entry, value: 20 }))
                }
            ]
        }
    ],
    cardAmountBounds: { floorMinor: 1, ceilingMinor: 100 }
};

it('merges untouched values while preserving zero, blank and removed entitlements', () => {
    const line = {
        ...createUnselectedLine({ vertical: VerticalEnum.PARTNER }),
        planVersionId: 'old',
        entitlements: [],
        limits: [
            { key: 'zero', value: 0 },
            { key: 'blank', value: { invalidText: '' } },
            { key: 'untouched', value: 10 }
        ]
    };
    const refreshed = refreshLineFromCatalog({ line, storedBase: base, options });
    expect(refreshed.planVersionId).toBe('new');
    expect(refreshed.entitlements).toEqual([]);
    expect(refreshed.limits).toEqual([
        { key: 'zero', value: 0 },
        { key: 'blank', value: { invalidText: '' } },
        { key: 'untouched', value: 20 }
    ]);
    expect(isProposalLineAdjusted({ line: refreshed })).toBe(true);
    expect(line.planVersionId).toBe('old');
});

it('keeps a retired plan and its complements unchanged', () => {
    const line = createUnselectedLine({ vertical: VerticalEnum.PARTNER });
    expect(
        refreshLineFromCatalog({ line, storedBase: { ...base, planId: 'retired' }, options })
    ).toBe(line);
});

it('refreshes unadjusted quotas and removes retired complements only on explicit refresh', () => {
    const line = {
        ...createUnselectedLine({ vertical: VerticalEnum.PARTNER }),
        entitlements: base.entitlements,
        limits: base.limits,
        complements: [{ addonVersionId: 'retired', quantity: 2 }]
    };
    const refreshed = refreshLineFromCatalog({ line, storedBase: base, options });
    expect(refreshed.entitlements).toEqual([{ key: 'quota', quota: 20 }]);
    expect(refreshed.complements).toEqual([]);
    expect(line.complements).toHaveLength(1);
});
