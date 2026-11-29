/**
 * @file tourist-plan-benefits.test.ts
 * @description HOS-2647: the per-plan traveller benefits come from the catalog. Two plans with
 * invented names and different grants prove names and rows are read from data, not from copy.
 */

import { EntitlementKeyEnum, LimitKeyEnum, UNLIMITED_LIMIT_VALUE } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import type { PublicPlanData } from '../../../src/lib/billing/fetch-plans';
import { buildTouristPlanBenefits } from '../../../src/lib/billing/tourist-plan-benefits';

const plan = (
    overrides: Partial<PublicPlanData> & Pick<PublicPlanData, 'slug' | 'name'>
): PublicPlanData => ({
    id: overrides.slug,
    vertical: 'tourist',
    description: '',
    category: 'tourist',
    monthlyPriceArs: 0,
    annualPriceArs: null,
    hasTrial: false,
    trialDays: 0,
    sortOrder: 0,
    isActive: true,
    inheritsTouristVip: false,
    entitlements: [],
    limits: {},
    ...overrides
});

const ids = (benefits: readonly { readonly id: string }[]) => benefits.map((b) => b.id);

describe('buildTouristPlanBenefits', () => {
    const basic = plan({
        slug: 'tourist-basic-test',
        name: 'Plan Zeta',
        sortOrder: 1,
        entitlements: [EntitlementKeyEnum.READ_REVIEWS],
        limits: { [LimitKeyEnum.MAX_FAVORITES]: 5 }
    });
    const plus = plan({
        slug: 'tourist-plus-test',
        name: 'Plan Omega',
        sortOrder: 2,
        monthlyPriceArs: 100000,
        entitlements: [
            EntitlementKeyEnum.READ_REVIEWS,
            EntitlementKeyEnum.CAN_COMPARE_ACCOMMODATIONS
        ],
        limits: {
            [LimitKeyEnum.MAX_FAVORITES]: UNLIMITED_LIMIT_VALUE,
            [LimitKeyEnum.MAX_COLLECTIONS]: 3
        }
    });

    it('takes plan names and order from the catalog data', () => {
        const result = buildTouristPlanBenefits({ plans: [plus, basic] });

        expect(result.map((p) => p.name)).toEqual(['Plan Zeta', 'Plan Omega']);
        expect(result.map((p) => p.slug)).toEqual(['tourist-basic-test', 'tourist-plus-test']);
    });

    it('lists only the rows each plan grants, with the catalog values', () => {
        const [first, second] = buildTouristPlanBenefits({ plans: [basic, plus] });

        expect(ids(first?.benefits ?? [])).toEqual(['favorites', 'reviews']);
        expect(first?.benefits.find((b) => b.id === 'favorites')?.value).toBe(5);
        expect(first?.benefits.find((b) => b.id === 'reviews')?.value).toBe('yes');

        expect(ids(second?.benefits ?? [])).toEqual([
            'favorites',
            'collections',
            'reviews',
            'compare'
        ]);
        expect(second?.benefits.find((b) => b.id === 'favorites')?.value).toBe('unlimited');
        expect(second?.benefits.find((b) => b.id === 'collections')?.value).toBe(3);
    });

    it('never lists a row the plan does not grant', () => {
        const [first] = buildTouristPlanBenefits({ plans: [basic] });

        expect(ids(first?.benefits ?? [])).not.toContain('compare');
        expect(ids(first?.benefits ?? [])).not.toContain('collections');
    });

    it('lists nothing for a plan that grants nothing', () => {
        const [empty] = buildTouristPlanBenefits({
            plans: [plan({ slug: 'tourist-empty-test', name: 'Plan Vacío' })]
        });

        expect(empty?.benefits).toEqual([]);
    });

    it('never lists a quota of zero as a granted benefit', () => {
        const [zero] = buildTouristPlanBenefits({
            plans: [
                plan({
                    slug: 'tourist-zero-test',
                    name: 'Plan Cero',
                    limits: { [LimitKeyEnum.MAX_FAVORITES]: 0, [LimitKeyEnum.MAX_COLLECTIONS]: 2 }
                })
            ]
        });

        expect(ids(zero?.benefits ?? [])).toEqual(['collections']);
    });

    it('skips inactive plans', () => {
        const result = buildTouristPlanBenefits({
            plans: [basic, plan({ slug: 'tourist-off-test', name: 'Plan Off', isActive: false })]
        });

        expect(result.map((p) => p.name)).toEqual(['Plan Zeta']);
    });

    it('returns no entries for an empty catalog', () => {
        expect(buildTouristPlanBenefits({ plans: [] })).toEqual([]);
    });

    it('reads label keys from the shared comparison copy', () => {
        const [first] = buildTouristPlanBenefits({ plans: [basic] });

        for (const benefit of first?.benefits ?? []) {
            expect(benefit.labelKey).toMatch(/^billing\.comparison\.row\./);
        }
    });

    describe('WhatsApp rows', () => {
        const whatsappIds = (benefits: readonly { readonly id: string }[]) =>
            ids(benefits).filter((id) => id.startsWith('whatsapp'));

        it('lists WhatsApp once when the plan grants both display and direct contact', () => {
            const [vip] = buildTouristPlanBenefits({
                plans: [
                    plan({
                        slug: 'tourist-vip-test',
                        name: 'Plan VIP',
                        entitlements: [
                            EntitlementKeyEnum.CAN_CONTACT_WHATSAPP_DISPLAY,
                            EntitlementKeyEnum.CAN_CONTACT_WHATSAPP_DIRECT
                        ]
                    })
                ]
            });

            expect(whatsappIds(vip?.benefits ?? [])).toEqual(['whatsappDirect']);
        });

        it('keeps the display row for a plan that only grants display', () => {
            const [display] = buildTouristPlanBenefits({
                plans: [
                    plan({
                        slug: 'tourist-display-test',
                        name: 'Plan Display',
                        entitlements: [EntitlementKeyEnum.CAN_CONTACT_WHATSAPP_DISPLAY]
                    })
                ]
            });

            expect(whatsappIds(display?.benefits ?? [])).toEqual(['whatsappDisplay']);
        });
    });
});
