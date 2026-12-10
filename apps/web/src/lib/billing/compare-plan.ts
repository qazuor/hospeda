import type { FetchPlansResult, PublicPlanData } from './fetch-plans';
import { fetchPublicPlans } from './fetch-plans';
import { resolvePlanBadge, touristBadgeCatalog } from './plan-badge';

const COMPARE_ENTITLEMENT = 'can_compare_accommodations';
const COMPARE_LIMIT = 'max_compare_items';

/**
 * Public comparison facts read from the tourist catalog (HOS-2554, HOS-2761).
 * Every field is catalog data, the same for every visitor, so a cached page can
 * render it.
 *
 * - `planName` / `planCapacity`: the first sellable plan that adds comparison
 *   over the free floor. `null` once the floor itself can compare.
 * - `freeCapacity`: how many listings a free account compares, when the floor
 *   carries the entitlement (absent otherwise). It tells a guest that signing up
 *   is enough to compare.
 * - `upgradeName` / `upgradeCapacity`: the first sellable plan that compares MORE
 *   than the floor (absent when no plan does).
 */
export interface ComparePlanFacts {
    readonly planName: string | null;
    readonly planCapacity?: number;
    readonly freeCapacity?: number;
    readonly upgradeName?: string;
    readonly upgradeCapacity?: number;
}

/** A positive safe integer, or `undefined` for a missing or invalid limit. */
function validCapacity(value: number | undefined): number | undefined {
    return value !== undefined && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

/** The comparison capacity a plan grants, `undefined` without the entitlement or a valid limit. */
function compareCapacity(plan: PublicPlanData | undefined): number | undefined {
    if (!plan?.entitlements.includes(COMPARE_ENTITLEMENT)) return undefined;
    return validCapacity(plan.limits[COMPARE_LIMIT]);
}

/**
 * Derive {@link ComparePlanFacts} from one catalog read. Pure, so it is tested
 * without the network.
 *
 * @param input - The catalog read.
 * @returns The comparison facts; `planName: null` and nothing else when the read failed.
 */
export function resolveComparePlan({
    result
}: {
    readonly result: FetchPlansResult;
}): ComparePlanFacts {
    const { floor, plans } = touristBadgeCatalog({ result });
    const planName = resolvePlanBadge({ result, entitlement: COMPARE_ENTITLEMENT });
    const planCapacity = planName
        ? compareCapacity(plans.find((plan) => plan.name === planName))
        : undefined;
    const freeCapacity = compareCapacity(floor);
    const upgrade = [...plans]
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .find((plan) => (compareCapacity(plan) ?? 0) > (freeCapacity ?? 0));
    const upgradeCapacity = compareCapacity(upgrade);
    return {
        planName,
        planCapacity,
        ...(freeCapacity !== undefined && { freeCapacity }),
        ...(upgrade &&
            upgradeCapacity !== undefined && { upgradeName: upgrade.name, upgradeCapacity })
    };
}

/** Read public comparison advertising metadata, omitting an unknown or invalid limit. */
export async function readComparePlan(): Promise<ComparePlanFacts> {
    const result = await fetchPublicPlans({ vertical: 'tourist' });
    return resolveComparePlan({ result });
}
