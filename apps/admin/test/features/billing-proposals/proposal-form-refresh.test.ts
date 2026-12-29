import {
    type CommercialProposalDetail,
    type CommercialProposalOptions,
    VerticalEnum
} from '@repo/schemas';
import { expect, it } from 'vitest';
import {
    createUnselectedLine,
    isProposalLineAdjusted
} from '@/features/billing-proposals/lib/proposal-form-line';
import { proposalFormFromDetail } from '@/features/billing-proposals/lib/proposal-form-mapping';
import { refreshLineFromCatalog } from '@/features/billing-proposals/lib/proposal-form-refresh';
import { sendProposal, sendVersion } from './send-fixtures';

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

const historicalDetail: CommercialProposalDetail = {
    ...sendProposal,
    status: 'DRAFT',
    draftLineBases: [
        {
            planVersionId: 'old',
            entitlements: base.entitlements,
            limits: base.limits
        }
    ],
    versions: [
        {
            ...sendVersion,
            status: 'DRAFT',
            content: {
                schemaVersion: 1,
                items: [],
                lines: [
                    {
                        vertical: VerticalEnum.PARTNER,
                        planId: base.planId,
                        planVersionId: 'old',
                        planName: 'Old plan',
                        adjusted: true,
                        entitlements: [{ key: 'quota', quota: 7, label: 'Quota' }],
                        limits: [
                            { key: 'zero', value: 0, label: 'Zero' },
                            { key: 'blank', value: 10, label: 'Blank' },
                            { key: 'untouched', value: 10, label: 'Untouched' }
                        ],
                        complements: []
                    }
                ]
            }
        }
    ]
};

it('hydrates the historical base absent from options and refreshes only untouched fields', () => {
    const form = proposalFormFromDetail({ detail: historicalDetail, options });
    const line = form.lines[0];
    if (!line) throw new Error('Expected the saved line');
    expect(line.baseUnavailable).toBe(false);
    expect(line.baseEntitlements).toEqual(base.entitlements);
    expect(line.entitlements).toEqual([{ key: 'quota', quota: 7 }]);
    const refreshed = refreshLineFromCatalog({
        line,
        storedBase: {
            ...base,
            entitlements: line.baseEntitlements,
            limits: line.baseLimits,
            unavailable: line.baseUnavailable
        },
        options
    });
    expect(refreshed.planVersionId).toBe('new');
    expect(refreshed.entitlements).toEqual([{ key: 'quota', quota: 7 }]);
    expect(refreshed.limits).toEqual([
        { key: 'zero', value: 0 },
        { key: 'blank', value: 20 },
        { key: 'untouched', value: 20 }
    ]);
    expect(isProposalLineAdjusted({ line: refreshed })).toBe(true);
    expect(line.planVersionId).toBe('old');
});

it('keeps a null historical base unavailable and does not silently refresh the version', () => {
    const form = proposalFormFromDetail({
        detail: { ...historicalDetail, draftLineBases: [null] },
        options
    });
    const line = form.lines[0];
    if (!line) throw new Error('Expected the saved line');
    expect(line.baseUnavailable).toBe(true);
    expect(
        refreshLineFromCatalog({
            line,
            storedBase: { ...base, unavailable: line.baseUnavailable },
            options
        })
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
