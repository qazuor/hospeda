/**
 * HOS-2783 spec 6.5 — pure WhatsApp quota terms: which terms exist, their
 * consumption order, balances, the notice period, and which term an interaction
 * is attributed to. Fixed clock; every date is an Argentina instant (UTC-3).
 */
import { TrialStatusEnum, UNLIMITED_LIMIT_VALUE, VerticalEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    assembleWhatsAppQuota,
    pickAttributionTerm,
    planWhatsAppQuotaTerms,
    type WhatsAppQuotaTermSpec,
    type WhatsAppVerticalQuotaInput
} from '../../../src/whatsapp/gate/whatsapp-quota-terms';

/** Midnight in Argentina of `YYYY-MM-DD`. */
const ar = (day: string, time = '00:00'): Date => new Date(`${day}T${time}:00-03:00`);

const ACC = VerticalEnum.ACCOMMODATION;
const VENUE = VerticalEnum.VENUE;
const EXP = VerticalEnum.EXPERIENCE;

function vertical(
    overrides: Partial<WhatsAppVerticalQuotaInput> & { vertical: VerticalEnum }
): WhatsAppVerticalQuotaInput {
    return {
        hasAccess: true,
        monthlyLimit: 0,
        trialLimit: undefined,
        trial: null,
        ...overrides
    };
}

function liveTrial(startedAt: Date, endsAt: Date): WhatsAppVerticalQuotaInput['trial'] {
    return { status: TrialStatusEnum.TRIAL_ACTIVE, startedAt, endsAt };
}

/** Plans and assembles with the used count per term id. */
function quotaOf(input: {
    now: Date;
    verticals: readonly WhatsAppVerticalQuotaInput[];
    used?: Readonly<Record<string, number>>;
}) {
    const plan = planWhatsAppQuotaTerms({ now: input.now, verticals: input.verticals });
    const quota = assembleWhatsAppQuota({
        specs: plan.specs,
        usedById: (spec: WhatsAppQuotaTermSpec) => input.used?.[spec.id] ?? 0
    });
    return { plan, quota };
}

describe('planWhatsAppQuotaTerms — which terms exist', () => {
    it('no vertical with access: no access, no terms', () => {
        const { plan } = quotaOf({
            now: ar('2026-12-02'),
            verticals: [vertical({ vertical: ACC, hasAccess: false, monthlyLimit: 300 })]
        });

        expect(plan.hasAccess).toBe(false);
        expect(plan.specs).toEqual([]);
    });

    it('trial alone: one trial term over [startedAt, endsAt) and a zero monthly term', () => {
        const { plan } = quotaOf({
            now: ar('2026-12-02'),
            verticals: [
                vertical({
                    vertical: ACC,
                    trialLimit: 50,
                    trial: liveTrial(ar('2026-11-10'), ar('2026-12-10'))
                })
            ]
        });

        expect(plan.specs.map((s) => [s.id, s.limit])).toEqual([
            ['trial:accommodation', 50],
            ['monthly', 0]
        ]);
        expect(plan.specs[0]?.window).toEqual({ from: ar('2026-11-10'), to: ar('2026-12-10') });
        expect(plan.specs[1]?.window).toEqual({ from: ar('2026-12-01'), to: ar('2027-01-01') });
    });

    it('AC-13: trial key present but endsAt already passed (status still TRIAL_ACTIVE): no trial term, reported', () => {
        const { plan } = quotaOf({
            now: ar('2026-12-10', '00:05'),
            verticals: [
                vertical({
                    vertical: ACC,
                    trialLimit: 50,
                    trial: liveTrial(ar('2026-11-10'), ar('2026-12-10'))
                })
            ]
        });

        expect(plan.specs.map((s) => s.id)).toEqual(['monthly']);
        expect(plan.skippedTrials).toEqual([ACC]);
        expect(plan.expiredTrials).toEqual([
            { vertical: ACC, window: { from: ar('2026-11-10'), to: ar('2026-12-10') } }
        ]);
    });

    it('trial key present but the trial is not TRIAL_ACTIVE or lacks dates: no term, reported', () => {
        const { plan } = quotaOf({
            now: ar('2026-12-02'),
            verticals: [
                vertical({
                    vertical: ACC,
                    trialLimit: 50,
                    trial: {
                        status: TrialStatusEnum.TRIAL_EXPIRED,
                        startedAt: ar('2026-11-10'),
                        endsAt: ar('2026-12-10')
                    }
                }),
                vertical({ vertical: VENUE, trialLimit: 50, trial: null })
            ]
        });

        expect(plan.specs.map((s) => s.id)).toEqual(['monthly']);
        expect(plan.skippedTrials).toEqual([ACC, VENUE]);
        expect(plan.expiredTrials).toEqual([]);
    });

    it('trial + paid plan in the same vertical: the effective set has no trial key, so only monthly', () => {
        const { plan } = quotaOf({
            now: ar('2026-12-02'),
            verticals: [
                vertical({
                    vertical: ACC,
                    monthlyLimit: 300,
                    trialLimit: undefined,
                    trial: liveTrial(ar('2026-11-10'), ar('2026-12-10'))
                })
            ]
        });

        expect(plan.specs.map((s) => [s.id, s.limit])).toEqual([['monthly', 300]]);
        expect(plan.skippedTrials).toEqual([]);
    });

    it('a trial key in a vertical WITHOUT access never counts', () => {
        const { plan } = quotaOf({
            now: ar('2026-12-02'),
            verticals: [
                vertical({ vertical: ACC, monthlyLimit: 300 }),
                vertical({
                    vertical: VENUE,
                    hasAccess: false,
                    trialLimit: 50,
                    trial: liveTrial(ar('2026-11-10'), ar('2026-12-10'))
                })
            ]
        });

        expect(plan.specs.map((s) => s.id)).toEqual(['monthly']);
    });

    it('sums the monthly limit across verticals with access (600 for two Premium)', () => {
        const { plan } = quotaOf({
            now: ar('2026-12-02'),
            verticals: [
                vertical({ vertical: ACC, monthlyLimit: 300 }),
                vertical({ vertical: VENUE, monthlyLimit: 300 }),
                vertical({ vertical: EXP, hasAccess: false, monthlyLimit: 300 })
            ]
        });

        expect(plan.specs).toHaveLength(1);
        expect(plan.specs[0]?.limit).toBe(600);
    });
});

describe('planWhatsAppQuotaTerms — consumption order', () => {
    it('trials by endsAt ascending, then monthly', () => {
        const { plan } = quotaOf({
            now: ar('2026-11-20'),
            verticals: [
                vertical({
                    vertical: ACC,
                    trialLimit: 50,
                    trial: liveTrial(ar('2026-11-15'), ar('2026-12-15'))
                }),
                vertical({
                    vertical: VENUE,
                    trialLimit: 50,
                    trial: liveTrial(ar('2026-11-01'), ar('2026-12-01'))
                }),
                vertical({ vertical: EXP, monthlyLimit: 300 })
            ]
        });

        expect(plan.specs.map((s) => s.id)).toEqual([
            'trial:venue',
            'trial:accommodation',
            'monthly'
        ]);
    });

    it('a tie on endsAt follows the WHATSAPP_VERTICALS order (accommodation, venue, experience)', () => {
        const ends = ar('2026-12-10');
        const { plan } = quotaOf({
            now: ar('2026-11-20'),
            verticals: [
                vertical({
                    vertical: EXP,
                    trialLimit: 50,
                    trial: liveTrial(ar('2026-11-10'), ends)
                }),
                vertical({
                    vertical: VENUE,
                    trialLimit: 50,
                    trial: liveTrial(ar('2026-11-10'), ends)
                }),
                vertical({
                    vertical: ACC,
                    trialLimit: 50,
                    trial: liveTrial(ar('2026-11-10'), ends)
                })
            ]
        });

        expect(plan.specs.map((s) => s.id)).toEqual([
            'trial:accommodation',
            'trial:venue',
            'trial:experience',
            'monthly'
        ]);
    });
});

describe('assembleWhatsAppQuota — balances', () => {
    const trialOnly = (_now: Date, endsAt = ar('2026-12-10')) => [
        vertical({ vertical: ACC, trialLimit: 50, trial: liveTrial(ar('2026-11-10'), endsAt) })
    ];

    it('the month boundary inside the trial does NOT reset it (49 used, 1 left on Dec 2)', () => {
        const { quota } = quotaOf({
            now: ar('2026-12-02'),
            verticals: trialOnly(ar('2026-12-02')),
            used: { 'trial:accommodation': 49 }
        });

        expect(quota.remainingTotal).toBe(1);
        expect(quota.limitTotal).toBe(50);
    });

    it('an extension keeps what was used: 50 used, nothing left after extending to Dec 20', () => {
        const { quota, plan } = quotaOf({
            now: ar('2026-12-12'),
            verticals: trialOnly(ar('2026-12-12'), ar('2026-12-20')),
            used: { 'trial:accommodation': 50 }
        });

        expect(plan.specs[0]?.window.to).toEqual(ar('2026-12-20'));
        expect(quota.remainingTotal).toBe(0);
    });

    it('an overdrawn term is clamped to 0 and does not eat another term', () => {
        const { quota } = quotaOf({
            now: ar('2026-12-02'),
            verticals: [
                vertical({
                    vertical: ACC,
                    monthlyLimit: 0,
                    trialLimit: 50,
                    trial: liveTrial(ar('2026-11-10'), ar('2026-12-10'))
                }),
                vertical({ vertical: VENUE, monthlyLimit: 300 })
            ],
            used: { 'trial:accommodation': 51, monthly: 10 }
        });

        expect(quota.terms.map((t) => [t.id, t.remaining])).toEqual([
            ['trial:accommodation', 0],
            ['monthly', 290]
        ]);
        expect(quota.remainingTotal).toBe(290);
    });

    it('AC-16: Premium venue + accommodation trial, 100 monthly from Dec 1-9: 50 + 200 = 250', () => {
        const { quota } = quotaOf({
            now: ar('2026-12-10', '12:00'),
            verticals: [
                vertical({
                    vertical: ACC,
                    trialLimit: 50,
                    trial: liveTrial(ar('2026-12-10'), ar('2027-01-09'))
                }),
                vertical({ vertical: VENUE, monthlyLimit: 300 })
            ],
            used: { monthly: 100 }
        });

        expect(quota.remainingTotal).toBe(250);
        expect(quota.terms[0]?.id).toBe('trial:accommodation');
    });

    it('two trials with 60 interactions: 50 to the earlier, 10 to the later, 40 left', () => {
        const { quota } = quotaOf({
            now: ar('2026-11-25'),
            verticals: [
                vertical({
                    vertical: ACC,
                    trialLimit: 50,
                    trial: liveTrial(ar('2026-11-01'), ar('2026-12-01'))
                }),
                vertical({
                    vertical: VENUE,
                    trialLimit: 50,
                    trial: liveTrial(ar('2026-11-15'), ar('2026-12-15'))
                })
            ],
            used: { 'trial:accommodation': 50, 'trial:venue': 10 }
        });

        expect(quota.remainingTotal).toBe(40);
    });

    it('any unlimited term absorbs the total', () => {
        const { quota } = quotaOf({
            now: ar('2026-12-02'),
            verticals: [
                vertical({ vertical: ACC, monthlyLimit: UNLIMITED_LIMIT_VALUE }),
                vertical({
                    vertical: VENUE,
                    trialLimit: 50,
                    trial: liveTrial(ar('2026-11-10'), ar('2026-12-10'))
                })
            ],
            used: { monthly: 5 }
        });

        expect(quota.limitTotal).toBe('unlimited');
        expect(quota.remainingTotal).toBe('unlimited');
        expect(quota.period).toBeNull();
    });
});

describe('assembleWhatsAppQuota — the notice period', () => {
    it('trial alone: trial_period from startedAt to endsAt (crosses the month)', () => {
        const { quota } = quotaOf({
            now: ar('2026-12-02'),
            verticals: [
                vertical({
                    vertical: ACC,
                    trialLimit: 50,
                    trial: liveTrial(ar('2026-11-10'), ar('2026-12-10'))
                })
            ]
        });

        expect(quota.period).toEqual({
            kind: 'trial_period',
            from: ar('2026-11-10'),
            to: ar('2026-12-10'),
            key: `trial:accommodation@${ar('2026-11-10').toISOString()}`
        });
    });

    it('monthly alone: calendar_month', () => {
        const { quota } = quotaOf({
            now: ar('2026-12-02'),
            verticals: [vertical({ vertical: ACC, monthlyLimit: 300 })]
        });

        expect(quota.period).toEqual({
            kind: 'calendar_month',
            from: ar('2026-12-01'),
            to: ar('2027-01-01'),
            key: `monthly@${ar('2026-12-01').toISOString()}`
        });
    });

    it('mixed: from = latest start, to = latest end', () => {
        const { quota } = quotaOf({
            now: ar('2026-12-12'),
            verticals: [
                vertical({
                    vertical: ACC,
                    trialLimit: 50,
                    trial: liveTrial(ar('2026-12-10'), ar('2027-01-09'))
                }),
                vertical({ vertical: VENUE, monthlyLimit: 300 })
            ]
        });

        expect(quota.period).toEqual({
            kind: 'mixed',
            from: ar('2026-12-10'),
            to: ar('2027-01-09'),
            key: `trial:accommodation@${ar('2026-12-10').toISOString()}|monthly@${ar('2026-12-01').toISOString()}`
        });
    });

    it('an extension moves `to` but not `from`', () => {
        const before = quotaOf({
            now: ar('2026-12-02'),
            verticals: [
                vertical({
                    vertical: ACC,
                    trialLimit: 50,
                    trial: liveTrial(ar('2026-11-10'), ar('2026-12-10'))
                })
            ]
        });
        const after = quotaOf({
            now: ar('2026-12-06'),
            verticals: [
                vertical({
                    vertical: ACC,
                    trialLimit: 50,
                    trial: liveTrial(ar('2026-11-10'), ar('2026-12-20'))
                })
            ]
        });

        expect(after.quota.period?.from).toEqual(before.quota.period?.from);
        expect(after.quota.period?.to).toEqual(ar('2026-12-20'));
        expect(after.quota.period?.key).toBe(before.quota.period?.key);
    });

    it('the key changes when the term set changes: trial alone, trial plus month, next month', () => {
        const trial = vertical({
            vertical: ACC,
            trialLimit: 50,
            trial: liveTrial(ar('2026-11-10'), ar('2026-12-20'))
        });
        const alone = quotaOf({ now: ar('2026-12-02'), verticals: [trial] });
        const mixed = quotaOf({
            now: ar('2026-12-02'),
            verticals: [trial, vertical({ vertical: VENUE, monthlyLimit: 300 })]
        });
        const january = quotaOf({
            now: ar('2027-01-02'),
            verticals: [vertical({ vertical: VENUE, monthlyLimit: 300 })]
        });
        const december = quotaOf({
            now: ar('2026-12-02'),
            verticals: [vertical({ vertical: VENUE, monthlyLimit: 300 })]
        });

        const keys = [alone, mixed, january, december].map(({ quota }) => quota.period?.key);
        expect(new Set(keys).size).toBe(4);
    });

    it('ignores zero-limit terms when choosing the kind', () => {
        const { quota } = quotaOf({
            now: ar('2026-12-02'),
            verticals: [
                vertical({
                    vertical: ACC,
                    monthlyLimit: 0,
                    trialLimit: 50,
                    trial: liveTrial(ar('2026-11-10'), ar('2026-12-10'))
                })
            ]
        });

        expect(quota.period?.kind).toBe('trial_period');
    });
});

describe('pickAttributionTerm', () => {
    function terms(input: {
        now: Date;
        verticals: readonly WhatsAppVerticalQuotaInput[];
        used?: Readonly<Record<string, number>>;
    }) {
        return quotaOf(input).quota.terms;
    }

    const mixed = [
        vertical({
            vertical: ACC,
            trialLimit: 50,
            trial: liveTrial(ar('2026-12-10'), ar('2027-01-09'))
        }),
        vertical({ vertical: VENUE, monthlyLimit: 300 })
    ];

    it('picks the first term in order with room (the trial before the monthly)', () => {
        const current = terms({ now: ar('2026-12-11'), verticals: mixed, used: { monthly: 100 } });

        expect(pickAttributionTerm({ current, snapshot: current }).id).toBe('trial:accommodation');
    });

    it('AC-15: the earlier trial is full, so the next goes to the later trial', () => {
        const current = terms({
            now: ar('2026-11-25'),
            verticals: [
                vertical({
                    vertical: ACC,
                    trialLimit: 50,
                    trial: liveTrial(ar('2026-11-01'), ar('2026-12-01'))
                }),
                vertical({
                    vertical: VENUE,
                    trialLimit: 50,
                    trial: liveTrial(ar('2026-11-15'), ar('2026-12-15'))
                })
            ],
            used: { 'trial:accommodation': 50 }
        });

        expect(pickAttributionTerm({ current, snapshot: current }).id).toBe('trial:venue');
    });

    it('AC-14: trial + subscription in the same vertical attributes to monthly', () => {
        const current = terms({
            now: ar('2026-12-02'),
            verticals: [
                vertical({
                    vertical: ACC,
                    monthlyLimit: 300,
                    trial: liveTrial(ar('2026-11-10'), ar('2026-12-10'))
                })
            ]
        });

        expect(pickAttributionTerm({ current, snapshot: current }).id).toBe('monthly');
    });

    it('race: nothing has room now, so it goes to the LAST term that had room in the gate snapshot', () => {
        const snapshot = terms({
            now: ar('2026-12-11'),
            verticals: mixed,
            used: { 'trial:accommodation': 49, monthly: 300 }
        });
        const current = terms({
            now: ar('2026-12-11'),
            verticals: mixed,
            used: { 'trial:accommodation': 50, monthly: 300 }
        });

        expect(pickAttributionTerm({ current, snapshot }).id).toBe('trial:accommodation');
    });

    it('race with two terms that had room: the fallback is the last of them in order', () => {
        const snapshot = terms({
            now: ar('2026-12-11'),
            verticals: mixed,
            used: { 'trial:accommodation': 49, monthly: 299 }
        });
        const current = terms({
            now: ar('2026-12-11'),
            verticals: mixed,
            used: { 'trial:accommodation': 50, monthly: 300 }
        });

        expect(pickAttributionTerm({ current, snapshot }).id).toBe('monthly');
    });

    it('unlimited: still attributes, to the first term in order (trial first)', () => {
        const current = terms({
            now: ar('2026-12-02'),
            verticals: [
                vertical({ vertical: VENUE, monthlyLimit: UNLIMITED_LIMIT_VALUE }),
                vertical({
                    vertical: ACC,
                    trialLimit: 50,
                    trial: liveTrial(ar('2026-11-10'), ar('2026-12-10'))
                })
            ]
        });

        expect(pickAttributionTerm({ current, snapshot: current }).id).toBe('trial:accommodation');
    });
});
