/**
 * @file billing/plan-families.ts
 * @description Splits an audience's plans into the groups the pricing page shows: common
 * accommodations, complexes, hotels and hostels (HOS-55, AC-14.1).
 *
 * The family comes from the public plan catalog and only groups and labels plans. A plan without
 * one (every other vertical, or an API older than HOS-55) belongs to the common group, so a page
 * whose plans are all common gets ONE group and renders exactly as it did before families existed.
 */

import { ACCOMMODATION_FAMILIES, type AccommodationFamily } from '@repo/schemas';

/** The least a plan needs to be placed in a group. */
export interface PlanWithFamily {
    readonly family?: AccommodationFamily | null | undefined;
}

/** One group of the pricing page, with its plans in the order they were given. */
export interface PlanFamilyGroup<TPlan extends PlanWithFamily> {
    readonly family: AccommodationFamily;
    /** Lower-case family: its segment in element ids and in the `pricing.families` copy. */
    readonly key: string;
    readonly plans: readonly TPlan[];
}

/**
 * The family a plan belongs to on the pricing page.
 *
 * @param params.plan - The plan.
 * @returns Its family, or `SINGLE` when it has none.
 */
export function resolvePlanFamily({
    plan
}: {
    readonly plan: PlanWithFamily;
}): AccommodationFamily {
    return plan.family ?? 'SINGLE';
}

/**
 * Split plans by family, in catalog order (common, complexes, hotels), dropping the families with no plan.
 *
 * @param params.plans - The plans, already in display order.
 * @returns One entry per family present. More than one means the page shows groups.
 */
export function groupPlansByFamily<TPlan extends PlanWithFamily>({
    plans
}: {
    readonly plans: readonly TPlan[];
}): readonly PlanFamilyGroup<TPlan>[] {
    return ACCOMMODATION_FAMILIES.map((family) => ({
        family,
        key: family.toLowerCase(),
        plans: plans.filter((plan) => resolvePlanFamily({ plan }) === family)
    })).filter((group) => group.plans.length > 0);
}
