import { getCatalogKey, VERTICAL_ACTIVATION_EVENT_BY_VERTICAL } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    catalogId,
    PRODUCTION_PLAN_CATALOG,
    PRODUCTION_PLAN_FREE_TOURIST_COMPARE_GRANT,
    PRODUCTION_PLAN_FREE_VISIBLE_PROMOTIONS_LIMIT
} from '../../../../../scripts/production-catalog/catalog.js';
import type {
    CatalogPlan,
    PlanVersionRow,
    PublicationContext
} from '../../../src/services/plan-catalog/plan-publication.types.js';
import { validatePublication } from '../../../src/services/plan-catalog/plan-publication.validation.js';

const keyClasses = new Map<string, string>();
const POST_BASELINE_KEYS = [
    PRODUCTION_PLAN_FREE_TOURIST_COMPARE_GRANT.entitlement,
    PRODUCTION_PLAN_FREE_TOURIST_COMPARE_GRANT.limit,
    PRODUCTION_PLAN_FREE_VISIBLE_PROMOTIONS_LIMIT.limit
];
for (const plan of PRODUCTION_PLAN_CATALOG) {
    for (const effect of [
        ...plan.version.entitlements,
        ...plan.version.limits,
        ...POST_BASELINE_KEYS
    ]) {
        const definition = getCatalogKey({ key: effect.key });
        if (!definition) throw new Error(`Unknown key ${effect.key}`);
        keyClasses.set(effect.key, definition.keyClass);
    }
}

type CatalogEntry = (typeof PRODUCTION_PLAN_CATALOG)[number];
type CatalogEffects = {
    readonly entitlements: PublicationContext['content']['entitlements'];
    readonly limits: PublicationContext['content']['limits'];
};

/**
 * The Tourist floor is validated as the CURRENT floor stands, not as the immutable
 * V2.4b baseline row (GUARD:G18 forbids editing it): data-migration 0191 added
 * `max_free_visible_promotions` (HOS-2589) and 0214 published comparison (HOS-2961),
 * and both keys are part of the Tourist floor DO list a new publication must carry.
 */
function postBaselineEffects(plan: CatalogEntry, effects: CatalogEffects): CatalogEffects {
    const isTouristFloor = plan.vertical === 'tourist' && plan.role === 'floor';
    if (!isTouristFloor) return effects;
    const grant = PRODUCTION_PLAN_FREE_TOURIST_COMPARE_GRANT;
    return {
        entitlements: [...effects.entitlements, { key: grant.entitlement.key }],
        limits: [
            ...effects.limits,
            { ...PRODUCTION_PLAN_FREE_VISIBLE_PROMOTIONS_LIMIT.limit },
            { ...grant.limit }
        ]
    };
}

function contextFor(plan: CatalogEntry): PublicationContext {
    const sameVertical = PRODUCTION_PLAN_CATALOG.filter((item) => item.vertical === plan.vertical);
    const catalog: CatalogPlan[] = sameVertical.map((item) => ({
        id: catalogId(`plan:${item.vertical}:${item.slug}`),
        name: item.slug,
        role: item.role,
        entitlementKeys: item.version.entitlements.map(({ key }) => key),
        currentVersion: {
            rank: item.version.rank,
            sellable: item.version.sellable,
            current: item.version.current,
            trialDays: item.version.trialDays
        } as PlanVersionRow
    }));
    return {
        planId: catalogId(`plan:${plan.vertical}:${plan.slug}`),
        vertical: plan.vertical,
        activationEvent: VERTICAL_ACTIVATION_EVENT_BY_VERTICAL[plan.vertical],
        role: plan.role,
        previous: null,
        catalog,
        content: {
            rank: plan.version.rank,
            sellable: plan.version.sellable,
            trialDays: plan.version.trialDays,
            graceDays: plan.version.graceDays,
            allowsPause: plan.version.allowsPause,
            inheritsTouristVip: plan.version.inheritsTouristVip,
            ...postBaselineEffects(plan, {
                entitlements: plan.version.entitlements.map((item) => ({
                    key: item.key,
                    ...('planQuota' in item ? { planQuota: item.planQuota } : {}),
                    ...('trialQuota' in item ? { trialQuota: item.trialQuota } : {})
                })),
                limits: plan.version.limits.map((item) => ({ key: item.key, value: item.value }))
            })
        },
        keyClasses
    };
}

describe('AC:V2:8 — every real catalog version passes action 18 validation', () => {
    it.each(PRODUCTION_PLAN_CATALOG)('$vertical/$slug', (plan) => {
        expect(() => validatePublication({ context: contextFor(plan) })).not.toThrow();
    });
});
