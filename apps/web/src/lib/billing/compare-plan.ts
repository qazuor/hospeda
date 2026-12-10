import { isUnlimitedLimit } from '@repo/schemas';
import { type CompareCapacity, type CompareUpgrade, comparesMore } from './compare-upgrade';
import type { FetchPlansResult, PublicPlanData } from './fetch-plans';
import { fetchPublicPlans } from './fetch-plans';
import { resolvePlanBadge, touristBadgeCatalog } from './plan-badge';

export type { CompareCapacity, CompareUpgrade } from './compare-upgrade';

const COMPARE_ENTITLEMENT = 'can_compare_accommodations';
const COMPARE_LIMIT = 'max_compare_items';

/**
 * Public comparison facts read from the tourist catalog (HOS-2554, HOS-2761).
 * Every field is catalog data, the same for every visitor, so a cached page can
 * render it.
 *
 * - `planName` / `planCapacity`: the first sellable plan that adds comparison
 *   over the free floor. `null` once the floor itself can compare.
 *   `planCapacity` is absent for an unlimited plan (the copy then names no number).
 * - `freeCapacity`: how many listings a free account compares, when the floor
 *   carries the entitlement (absent otherwise). It tells a guest that signing up
 *   is enough to compare.
 * - `upgrades`: every sellable plan that compares MORE than the floor, in catalog
 *   order. Which one to advertise depends on the viewer's own cap, which only the
 *   client knows, so the choice is `pickCompareUpgrade`'s (`./compare-upgrade`), in the browser.
 */
export interface ComparePlanFacts {
    readonly planName: string | null;
    readonly planCapacity?: number;
    readonly freeCapacity?: CompareCapacity;
    readonly upgrades?: readonly CompareUpgrade[];
}

/** A positive capacity, `'unlimited'` for the sentinel, or `undefined` for a missing or invalid limit. */
function validCapacity(value: number | undefined): CompareCapacity | undefined {
    if (value === undefined || Number.isNaN(value)) return undefined;
    if (isUnlimitedLimit({ value })) return 'unlimited';
    return Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

/** The comparison capacity a plan grants, `undefined` without the entitlement or a valid limit. */
function compareCapacity(plan: PublicPlanData | undefined): CompareCapacity | undefined {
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
    const gatingCapacity = planName
        ? compareCapacity(plans.find((plan) => plan.name === planName))
        : undefined;
    const planCapacity = typeof gatingCapacity === 'number' ? gatingCapacity : undefined;
    const freeCapacity = compareCapacity(floor);
    const upgrades = [...plans]
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .flatMap((plan): CompareUpgrade[] => {
            const capacity = compareCapacity(plan);
            return capacity !== undefined && comparesMore({ a: capacity, b: freeCapacity })
                ? [{ name: plan.name, capacity }]
                : [];
        });
    return {
        planName,
        planCapacity,
        ...(freeCapacity !== undefined && { freeCapacity }),
        ...(upgrades.length > 0 && { upgrades })
    };
}

/** How long a catalog read is reused (ms). Short, so a catalog edit shows up within a minute. */
const CATALOG_CACHE_TTL_MS = 60_000;

let cached: { readonly at: number; readonly read: Promise<FetchPlansResult> } | undefined;

/** Drop the memoized catalog read. Test-only. */
export function resetComparePlanCacheForTests(): void {
    cached = undefined;
}

/**
 * The tourist catalog read, memoized in-process for {@link CATALOG_CACHE_TTL_MS}.
 * The in-flight promise is what is cached, so concurrent callers (every card on a
 * listing page) share one request. A failed read (rejection or `ok: false`) is
 * dropped so an error is never served from cache.
 */
function readTouristCatalog(): Promise<FetchPlansResult> {
    const now = Date.now();
    if (cached && now - cached.at < CATALOG_CACHE_TTL_MS) return cached.read;
    const read = fetchPublicPlans({ vertical: 'tourist' });
    const entry = { at: now, read };
    cached = entry;
    const drop = (): void => {
        if (cached === entry) cached = undefined;
    };
    read.then((result) => {
        if (!result.ok) drop();
    }, drop);
    return read;
}

/**
 * Read public comparison advertising metadata, omitting an unknown or invalid limit.
 * The catalog is public and identical for every visitor (never per-user), so the
 * cross-request in-process memo is session-safe.
 */
export async function readComparePlan(): Promise<ComparePlanFacts> {
    const result = await readTouristCatalog();
    return resolveComparePlan({ result });
}
