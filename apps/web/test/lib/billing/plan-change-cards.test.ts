/**
 * @file plan-change-cards.test.ts
 * @description HOS-2713: the plan-change offer view is built only from the plan catalog.
 */
import type { PublicPlanCatalogResponse } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { buildPlanChangeOfferView, resolvePlanChangeAction } from '@/lib/billing/plan-change-cards';
import { createTranslations } from '@/lib/i18n';

const id = (n: number) => `123e4567-e89b-42d3-a456-4266141740${String(n).padStart(2, '0')}`;
const { t } = createTranslations('es');

function plan(
    slug: string,
    order: number,
    options: ReadonlyArray<readonly [number, 'monthly' | 'annual', number]>,
    extra: Partial<PublicPlanCatalogResponse['plans'][number]> = {}
): PublicPlanCatalogResponse['plans'][number] {
    return {
        planId: id(order),
        planVersionId: id(order + 50),
        slug,
        name: slug,
        description: null,
        pricingOrder: order,
        rank: order,
        trialDays: 0,
        inheritsTouristVip: false,
        entitlements: [],
        limits: {},
        billingOptions: options.map(([n, cycle, amount]) => ({
            id: id(n),
            cycle,
            amount,
            currency: 'ARS' as const
        })),
        ...extra
    };
}

function view(plans: PublicPlanCatalogResponse['plans'], current: string | null) {
    return buildPlanChangeOfferView({
        catalog: { vertical: 'accommodation', plans, floor: null, trialOffer: null },
        currentBillingOptionId: current,
        locale: 'es',
        intlLocale: 'es-AR',
        t
    });
}

describe('buildPlanChangeOfferView', () => {
    it('orders plans by pricingOrder and drops a plan with no monthly price', () => {
        const result = view(
            [
                plan('b', 2, [[2, 'monthly', 200000]]),
                plan('a', 1, [[1, 'monthly', 100000]]),
                plan('annual-only', 3, [[3, 'annual', 900000]])
            ],
            null
        );
        expect(result.plans.map((p) => p.slug)).toEqual(['a', 'b']);
    });

    it('lists only the periods some plan is sold in, in selector order', () => {
        const result = view(
            [
                plan('a', 1, [
                    [1, 'annual', 1000000],
                    [2, 'monthly', 100000]
                ])
            ],
            null
        );
        expect(result.cycles).toEqual(['monthly', 'annual']);
        expect(result.defaultCycle).toBe('monthly');
    });

    it('starts on the period of the current subscription and flags only its own option', () => {
        const result = view(
            [
                plan('a', 1, [
                    [1, 'monthly', 100000],
                    [2, 'annual', 1000000]
                ])
            ],
            id(2)
        );
        expect(result.defaultCycle).toBe('annual');
        expect(result.plans[0]?.options.annual?.isCurrent).toBe(true);
        expect(result.plans[0]?.options.monthly?.isCurrent).toBe(false);
    });

    it('prices an option in the locale and keeps centavos only when there are some', () => {
        const result = view(
            [
                plan('a', 1, [
                    [1, 'monthly', 350050],
                    [2, 'annual', 3500000]
                ])
            ],
            null
        );
        expect(result.plans[0]?.options.monthly?.priceText).toMatch(/3[.]500,50/u);
        expect(result.plans[0]?.options.annual?.priceText).toMatch(/35[.]000$/u);
        expect(result.plans[0]?.options.monthly?.label).toMatch(/ · por mes · /u);
    });

    it('reads inclusions from the catalog: caps first, zero caps left out, unlimited spelled out', () => {
        const result = view(
            [
                plan('a', 1, [[1, 'monthly', 100000]], {
                    entitlements: ['publish_accommodations'],
                    limits: { max_accommodations: 2147483647, max_photos_per_accommodation: 0 }
                })
            ],
            null
        );
        const items = result.plans[0]?.visible ?? [];
        expect(items.map((item) => (item.kind === 'limit' ? item.text : item.label))).toEqual([
            'Alojamientos publicados: Ilimitados',
            'Publicar alojamientos'
        ]);
    });

    it('announces the inherited traveler benefits once for an owner plan that has them', () => {
        const result = view(
            [plan('a', 1, [[1, 'monthly', 100000]], { inheritsTouristVip: true })],
            null
        );
        expect(result.plans[0]?.visible[0]).toMatchObject({ id: 'group-tourist-vip' });
    });

    it('keeps an annual-only current plan, with its card in the annual period', () => {
        const result = view(
            [plan('a', 1, [[1, 'monthly', 100000]]), plan('legacy', 2, [[2, 'annual', 900000]])],
            id(2)
        );
        expect(result.plans.map((p) => p.slug)).toEqual(['a', 'legacy']);
        expect(result.cycles).toEqual(['monthly', 'annual']);
        expect(result.defaultCycle).toBe('annual');
        expect(result.plans[1]?.options.monthly).toBeUndefined();
        expect(result.plans[1]?.options.annual?.isCurrent).toBe(true);
    });

    it('still leaves out an annual-only plan the subscription is not on', () => {
        const result = view(
            [plan('a', 1, [[1, 'monthly', 100000]]), plan('x', 2, [[2, 'annual', 900000]])],
            id(1)
        );
        expect(result.plans.map((p) => p.slug)).toEqual(['a']);
    });

    it('has no periods at all when nothing is sold', () => {
        expect(view([], null).cycles).toEqual([]);
    });
});

describe('resolvePlanChangeAction', () => {
    it.each([
        [true, true, 'current'],
        [true, false, 'changePeriod'],
        [false, false, 'changePlan']
    ] as const)('plan=%s option=%s -> %s', (isCurrentPlan, isCurrentOption, expected) => {
        expect(resolvePlanChangeAction({ isCurrentPlan, isCurrentOption })).toBe(expected);
    });
});

describe('buildPlanChangeOfferView action kinds (HOS-2727)', () => {
    const plans = [
        plan('a', 1, [
            [1, 'monthly', 100000],
            [2, 'annual', 1000000]
        ]),
        plan('b', 2, [
            [3, 'monthly', 200000],
            [4, 'annual', 2000000]
        ])
    ];

    it('flags the own plan in the other period as a period change, not as current', () => {
        const result = view(plans, id(1));
        const own = result.plans[0];
        expect(own?.isCurrentPlan).toBe(true);
        expect(own?.currentCycle).toBe('monthly');
        expect(own?.options.monthly?.action).toBe('current');
        expect(own?.options.annual?.action).toBe('changePeriod');
        expect(own?.options.annual?.isCurrent).toBe(false);
    });

    it('treats every option of another plan as a plan change', () => {
        const other = view(plans, id(1)).plans[1];
        expect(other?.isCurrentPlan).toBe(false);
        expect(other?.currentCycle).toBeNull();
        expect(other?.options.monthly?.action).toBe('changePlan');
        expect(other?.options.annual?.action).toBe('changePlan');
    });

    it('treats nothing as current when the subscription option is unknown', () => {
        const result = view(plans, null);
        expect(result.plans.every((p) => !p.isCurrentPlan)).toBe(true);
    });
});
