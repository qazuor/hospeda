import { LimitKeyEnum, UNLIMITED_LIMIT_VALUE } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { resolveAiQuotaUpsellPlan } from '@/lib/ai-quota-upsell-plan';
import type { PublicPlanData } from '@/lib/billing/fetch-plans';

const CHAT = LimitKeyEnum.MAX_AI_CHAT_CONSUMER_PER_MONTH;
const SEARCH = LimitKeyEnum.MAX_AI_SEARCH_PER_MONTH;

const plan = (name: string, price: number, limits: Record<string, number>): PublicPlanData =>
    ({ id: name, slug: name, name, monthlyPriceArs: price, limits }) as unknown as PublicPlanData;

const CATALOG = [
    plan('Fixture Gold', 9000, { [CHAT]: UNLIMITED_LIMIT_VALUE, [SEARCH]: 100 }),
    plan('Fixture Silver', 3000, { [CHAT]: 40, [SEARCH]: 50 }),
    plan('Fixture Zero', 100, { [CHAT]: 0 })
];

describe('resolveAiQuotaUpsellPlan', () => {
    it('should pick the cheapest plan with a higher chat limit, by catalog name', () => {
        // Arrange + Act
        const { plan: picked } = resolveAiQuotaUpsellPlan({
            plans: CATALOG,
            kind: 'chat',
            currentLimit: 10
        });

        // Assert
        expect(picked?.name).toBe('Fixture Silver');
    });

    it('should skip a plan that is not higher and treat unlimited as higher', () => {
        // Arrange + Act
        const { plan: picked } = resolveAiQuotaUpsellPlan({
            plans: CATALOG,
            kind: 'chat',
            currentLimit: 40
        });

        // Assert
        expect(picked?.name).toBe('Fixture Gold');
    });

    it('should offer nothing to a viewer already at the top', () => {
        // Arrange + Act
        const { plan: picked } = resolveAiQuotaUpsellPlan({
            plans: CATALOG,
            kind: 'chat',
            currentLimit: UNLIMITED_LIMIT_VALUE
        });

        // Assert
        expect(picked).toBeUndefined();
    });

    it('should offer nothing when no plan has a higher limit', () => {
        // Arrange + Act
        const { plan: picked } = resolveAiQuotaUpsellPlan({
            plans: CATALOG,
            kind: 'search',
            currentLimit: 100
        });

        // Assert
        expect(picked).toBeUndefined();
    });

    it('should read the search limit key for kind search', () => {
        // Arrange + Act
        const { plan: picked } = resolveAiQuotaUpsellPlan({
            plans: CATALOG,
            kind: 'search',
            currentLimit: 20
        });

        // Assert
        expect(picked?.name).toBe('Fixture Silver');
    });

    it('should work from a free viewer with limit 0 and ignore zero-limit plans', () => {
        // Arrange + Act
        const { plan: picked } = resolveAiQuotaUpsellPlan({
            plans: CATALOG,
            kind: 'chat',
            currentLimit: 0
        });

        // Assert
        expect(picked?.name).toBe('Fixture Silver');
    });
});
