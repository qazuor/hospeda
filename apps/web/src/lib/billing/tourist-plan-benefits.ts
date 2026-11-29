/**
 * @file tourist-plan-benefits.ts
 * @description Per-plan traveller benefits for the public benefits page, derived from the
 * sellable catalog (HOS-2647).
 *
 * The benefits a traveller plan grants are never written as copy. They are read off each plan's
 * own `entitlements` and `limits` through the same row model and cell resolver the tourist
 * comparison table (`/planes/turistas`) uses, so a plan that gains or loses a grant changes this
 * list with no edit here. Plan names come from the catalog too (the caller localizes them).
 *
 * Only rows a plan actually grants are returned. Rows announced as `upcoming` are skipped:
 * a benefits list must not advertise something nobody can use yet.
 *
 * Direct WhatsApp contact supersedes showing the owner's number ("WhatsApp directo con el
 * propietario" already says the traveller can reach the owner), so a plan granting both lists
 * WhatsApp once. The comparison table keeps both rows: there each one is a separate capability.
 */

import type {
    CellRendered,
    PlanCellSource,
    RowConfig
} from '@/components/billing/plan-comparison-rows';
import { resolveGroupCell } from '@/components/billing/plan-comparison-source';
import {
    getActivePlans,
    getComparisonGroups,
    getVisibleRows
} from '@/components/billing/plan-comparison-table.helpers';
import type { PublicPlanData } from '@/lib/billing/fetch-plans';

/** A granted value: an included yes/no row, an unlimited quota, or a numeric quota. */
export type TouristBenefitValue = Exclude<CellRendered, 'no'>;

/** One benefit a plan grants. */
export interface TouristPlanBenefit {
    /** Stable row id (e.g. `favorites`). */
    readonly id: string;
    /** i18n key of the row label (`billing.comparison.row.*`). */
    readonly labelKey: string;
    /** What the plan grants for this row. */
    readonly value: TouristBenefitValue;
}

/** One traveller plan with the benefits the catalog grants it. */
export interface TouristPlanBenefits {
    readonly slug: string;
    /** Catalog name; the caller may localize it by slug. */
    readonly name: string;
    readonly benefits: readonly TouristPlanBenefit[];
}

/**
 * Build the per-plan benefit lists for the tourist vertical.
 *
 * @param params.plans - The tourist catalog as returned by `fetchPublicPlans({ vertical: 'tourist' })`.
 * @returns One entry per active traveller plan, in display order, each with only the rows it grants.
 */
export function buildTouristPlanBenefits({
    plans
}: {
    readonly plans: readonly PublicPlanData[];
}): readonly TouristPlanBenefits[] {
    const activePlans = getActivePlans({ plans, audience: 'tourist' });
    const cellPlans: readonly PlanCellSource[] = activePlans;
    const rows: readonly RowConfig[] = getComparisonGroups('tourist').flatMap((group) =>
        getVisibleRows({ rows: group.rows, plans: cellPlans, group })
    );

    return activePlans.map((plan) => ({
        slug: plan.slug,
        name: plan.name,
        benefits: withoutRedundantWhatsapp(
            rows.flatMap((row): readonly TouristPlanBenefit[] => {
                if (row.status !== 'available') return [];
                const value = resolveGroupCell({
                    group: {},
                    cell: row.cell,
                    plan,
                    touristVipPlan: null
                });
                // A zero quota is shown as "0" in the comparison table, but in an "includes" list it
                // would claim something the plan does not grant.
                if (value === 'no' || value === 0) return [];
                return [{ id: row.id, labelKey: row.labelKey, value }];
            })
        )
    }));
}

/** Drop the display-only WhatsApp row when the direct-contact row is also granted. */
function withoutRedundantWhatsapp(
    benefits: readonly TouristPlanBenefit[]
): readonly TouristPlanBenefit[] {
    if (!benefits.some((b) => b.id === 'whatsappDirect')) return benefits;
    return benefits.filter((b) => b.id !== 'whatsappDisplay');
}
