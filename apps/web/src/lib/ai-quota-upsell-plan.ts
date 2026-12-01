/**
 * @file ai-quota-upsell-plan.ts
 * @description Picks the tourist plan to offer when a viewer nears or hits a
 * monthly AI quota (HOS-2674, spec 4.3). The plan name always comes from the
 * catalog, never from code.
 *
 * @module lib/ai-quota-upsell-plan
 */

import { LimitKeyEnum, UNLIMITED_LIMIT_VALUE } from '@repo/schemas';
import type { PublicPlanData } from '@/lib/billing/fetch-plans';

/** The two tourist quotas that can be upsold. */
export type AiQuotaUpsellKind = 'chat' | 'search';

const LIMIT_KEY_BY_KIND: Readonly<Record<AiQuotaUpsellKind, string>> = {
    chat: LimitKeyEnum.MAX_AI_CHAT_CONSUMER_PER_MONTH,
    search: LimitKeyEnum.MAX_AI_SEARCH_PER_MONTH
};

/** Input of {@link resolveAiQuotaUpsellPlan}. */
export interface ResolveAiQuotaUpsellPlanInput {
    /** Active sellable tourist plans (`touristBadgeCatalog().plans`). */
    readonly plans: readonly PublicPlanData[];
    /** Which quota is being upsold. */
    readonly kind: AiQuotaUpsellKind;
    /** The viewer's current monthly limit for that quota. */
    readonly currentLimit: number;
}

/**
 * Returns the cheapest plan whose monthly limit for the quota is greater than
 * the viewer's current one. The unlimited sentinel counts as greater than any
 * finite limit. A plan with no limit entry or a zero limit never qualifies.
 *
 * @param input - {@link ResolveAiQuotaUpsellPlanInput}
 * @returns `{ plan }`: the catalog plan to offer, or `undefined` when none offers more.
 */
export function resolveAiQuotaUpsellPlan({
    plans,
    kind,
    currentLimit
}: ResolveAiQuotaUpsellPlanInput): { readonly plan: PublicPlanData | undefined } {
    const key = LIMIT_KEY_BY_KIND[kind];
    // An unlimited viewer has nothing above them.
    if (currentLimit >= UNLIMITED_LIMIT_VALUE) return { plan: undefined };
    const candidates = plans.filter((plan) => {
        const limit = plan.limits[key];
        return typeof limit === 'number' && limit > 0 && limit > currentLimit;
    });
    const plan = candidates.reduce<PublicPlanData | undefined>(
        (cheapest, candidate) =>
            !cheapest || candidate.monthlyPriceArs < cheapest.monthlyPriceArs
                ? candidate
                : cheapest,
        undefined
    );
    return { plan };
}
