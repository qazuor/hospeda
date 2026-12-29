/**
 * @file billing/fetch-plans.ts
 * @description Runtime reader for the current, sellable public plan catalog.
 */

import {
    type AccommodationFamily,
    type BillingPlanCategory,
    PublicPlanCatalogResponseSchema,
    type PublicPlanCatalogVertical
} from '@repo/schemas';
import { z } from 'zod';
import { getApiUrl } from '@/lib/env';

/**
 * Upper bound for one catalog read. The catalog is read from SSR renders of cards, headers and
 * listings, so a hanging API must degrade to the copy-without-plan fallback instead of hanging
 * the page. Shorter than the API client's 10s default on purpose: no page waits on plan names.
 */
export const PLAN_CATALOG_TIMEOUT_MS = 4_000;

/** Pricing card data mapped from the public sellable catalog. */
export interface PublicPlanData {
    readonly id: string;
    readonly planVersionId?: string;
    readonly vertical: PublicPlanCatalogVertical;
    readonly slug: string;
    readonly name: string;
    readonly description: string;
    readonly category: BillingPlanCategory;
    /**
     * Accommodation family of the plan (HOS-55): common, complex or hotel. It only groups the
     * pricing page. Absent on every other vertical, on the floor plan, and when the API
     * predates the field.
     */
    readonly family?: AccommodationFamily;
    readonly monthlyPriceArs: number;
    readonly annualPriceArs: number | null;
    /**
     * Whether this card may promise a free trial. Comes ONLY from the catalog's
     * `trialOffer` (the API's decision, HOS-1967) — never from the sellable
     * version's own `trial_days`.
     */
    readonly hasTrial: boolean;
    /** The trial length of `trialOffer`, or `0` when there is no offer. */
    readonly trialDays: number;
    readonly sortOrder: number;
    readonly isActive: boolean;
    readonly inheritsTouristVip: boolean;
    readonly entitlements: readonly string[];
    readonly limits: Readonly<Record<string, number>>;
    readonly billingOptions?: { readonly monthly: string; readonly annual: string | null };
    /**
     * Entitlement keys the vertical sells through a priced, live add-on (HOS-3121), as the
     * catalog reports them. Absent when the API predates the field: nothing is promised.
     */
    readonly addonEntitlements?: readonly string[];
    /**
     * Limit keys the vertical raises through a priced, live add-on (HOS-3196). Absent when the
     * API predates the field: nothing is promised.
     */
    readonly addonLimits?: readonly string[];
    /**
     * How much a priced add-on adds to each limit key (HOS-3204). Absent when the API predates
     * the field: the table keeps the plain «con complemento» text.
     */
    readonly addonLimitIncrements?: Readonly<Record<string, number>>;
    /** Limit keys sold in several add-on amounts (HOS-3204): «Desde +N». */
    readonly addonLimitsWithSeveralIncrements?: readonly string[];
}

export type FetchPlansResult =
    | { readonly ok: true; readonly plans: readonly PublicPlanData[] }
    | { readonly ok: false; readonly error: string };

const CATEGORY_BY_VERTICAL: Record<PublicPlanCatalogVertical, BillingPlanCategory> = {
    accommodation: 'owner',
    tourist: 'tourist',
    venue: 'owner',
    experience: 'owner'
};

/** The vertical's trial offer as decided by the API; `null` means "promise nothing". */
type TrialOffer = { readonly trialDays: number } | null;

/** Map a catalog plan when it has a monthly billing choice. */
function mapSellablePlan(
    plan: {
        planId: string;
        planVersionId: string;
        slug: string;
        name: string;
        description: string | null;
        family?: AccommodationFamily | null | undefined;
        pricingOrder: number;
        rank: number;
        inheritsTouristVip: boolean;
        entitlements: string[];
        limits: Record<string, number>;
        billingOptions: { id: string; cycle: string; amount: number }[];
    },
    vertical: PublicPlanCatalogVertical,
    trialOffer: TrialOffer,
    addonEntitlements: readonly string[],
    addonLimits: readonly string[],
    addonLimitIncrements: Readonly<Record<string, number>>,
    addonLimitsWithSeveralIncrements: readonly string[]
): PublicPlanData | null {
    const monthly = plan.billingOptions.find((option) => option.cycle === 'monthly');
    if (!monthly) return null;
    const annual = plan.billingOptions.find((option) => option.cycle === 'annual');
    return {
        id: plan.planId,
        planVersionId: plan.planVersionId,
        vertical,
        slug: plan.slug,
        name: plan.name,
        description: plan.description ?? '',
        category: CATEGORY_BY_VERTICAL[vertical],
        ...(plan.family ? { family: plan.family } : {}),
        monthlyPriceArs: monthly.amount,
        annualPriceArs: annual?.amount ?? null,
        hasTrial: trialOffer !== null,
        trialDays: trialOffer?.trialDays ?? 0,
        sortOrder: plan.pricingOrder,
        isActive: true,
        inheritsTouristVip: plan.inheritsTouristVip,
        entitlements: plan.entitlements,
        limits: plan.limits,
        billingOptions: { monthly: monthly.id, annual: annual?.id ?? null },
        addonEntitlements,
        addonLimits,
        addonLimitIncrements,
        addonLimitsWithSeveralIncrements
    };
}

export const FREE_TIER_CARD_SLUG: Partial<Record<PublicPlanCatalogVertical, string>> = {
    tourist: 'tourist-free'
};

function mapFloor(
    floor: {
        planId: string;
        slug: string;
        name: string;
        description: string | null;
        pricingOrder: number;
        rank: number;
        inheritsTouristVip?: boolean;
        entitlements: string[];
        limits: Record<string, number>;
    },
    vertical: PublicPlanCatalogVertical
): PublicPlanData | null {
    const slug = FREE_TIER_CARD_SLUG[vertical];
    if (!slug) return null;
    return {
        id: floor.planId,
        vertical,
        slug,
        name: floor.name,
        description: floor.description ?? '',
        category: CATEGORY_BY_VERTICAL[vertical],
        monthlyPriceArs: 0,
        annualPriceArs: null,
        hasTrial: false,
        trialDays: 0,
        sortOrder: Number.NEGATIVE_INFINITY,
        isActive: true,
        inheritsTouristVip: false,
        entitlements: floor.entitlements,
        limits: floor.limits
    };
}

/**
 * Read one vertical's current, sellable catalog. Plans without a monthly
 * billing option are omitted because the pricing surface cannot sell them.
 * This reader never throws; transport, timeout, envelope, and schema failures
 * degrade to `ok: false`.
 */
export async function fetchPublicPlans({
    vertical,
    apiUrl,
    timeoutMs = PLAN_CATALOG_TIMEOUT_MS
}: {
    readonly vertical: PublicPlanCatalogVertical;
    /** API base URL. Defaults to the server-side env; a browser island passes its own prop. */
    readonly apiUrl?: string;
    /** Abort the read after this many ms. Defaults to {@link PLAN_CATALOG_TIMEOUT_MS}. */
    readonly timeoutMs?: number;
}): Promise<FetchPlansResult> {
    const url = `${apiUrl?.replace(/\/$/, '') ?? getApiUrl()}/api/v1/public/plan-catalog?vertical=${encodeURIComponent(vertical)}`;
    try {
        const response = await fetch(url, {
            headers: { Accept: 'application/json' },
            signal: AbortSignal.timeout(timeoutMs)
        });
        if (!response.ok) {
            return { ok: false, error: `Public plan catalog returned HTTP ${response.status}` };
        }
        const envelope = z
            .object({ success: z.literal(true), data: z.unknown().optional() })
            .safeParse(await response.json());
        if (!envelope.success) {
            return { ok: false, error: 'Unexpected public plan catalog response envelope' };
        }
        const parsed = PublicPlanCatalogResponseSchema.safeParse(envelope.data.data);
        if (!parsed.success || parsed.data.vertical !== vertical) {
            return { ok: false, error: 'Invalid public plan catalog response' };
        }

        // An absent offer (an API older than HOS-1967) promises nothing.
        const trialOffer: TrialOffer = parsed.data.trialOffer ?? null;
        // Likewise an absent list sells no add-on (HOS-3121).
        const addonEntitlements = parsed.data.addonEntitlements ?? [];
        const addonLimits = parsed.data.addonLimits ?? [];
        const addonLimitIncrements = parsed.data.addonLimitIncrements ?? {};
        const addonLimitsWithSeveralIncrements = parsed.data.addonLimitsWithSeveralIncrements ?? [];
        const plans = parsed.data.plans
            .slice()
            .sort((left, right) => left.pricingOrder - right.pricingOrder || left.rank - right.rank)
            .map((plan) =>
                mapSellablePlan(
                    plan,
                    vertical,
                    trialOffer,
                    addonEntitlements,
                    addonLimits,
                    addonLimitIncrements,
                    addonLimitsWithSeveralIncrements
                )
            )
            .filter((plan): plan is PublicPlanData => plan !== null);
        const floor = parsed.data.floor ? mapFloor(parsed.data.floor, vertical) : null;
        return { ok: true, plans: floor ? [floor, ...plans] : plans };
    } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : 'Network error' };
    }
}

/** Keep remaining category-based comparison consumers active-only and ordered. */
export function filterPlansByCategory(
    plans: readonly PublicPlanData[],
    category: BillingPlanCategory
): readonly PublicPlanData[] {
    return plans
        .filter((plan) => plan.isActive && plan.category === category)
        .slice()
        .sort((left, right) => left.sortOrder - right.sortOrder);
}

/**
 * HOS-2437: names of the plans that grant `entitlement`, in catalog order. An unreadable
 * catalog yields no names, so a gate that uses them names no plan rather than a guessed one.
 */
export function planNamesWithEntitlement({
    result,
    entitlement
}: {
    readonly result: FetchPlansResult;
    readonly entitlement: string;
}): readonly string[] {
    if (!result.ok) return [];
    return result.plans
        .filter((plan) => plan.entitlements.includes(entitlement))
        .map((plan) => plan.name);
}
