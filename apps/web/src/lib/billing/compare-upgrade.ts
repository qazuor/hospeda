/**
 * @file compare-upgrade.ts
 * @description Client-safe half of the comparison catalog facts (HOS-2761): the
 * capacity type and the choice of which plan to advertise to a viewer. Kept
 * apart from `compare-plan.ts`, which reads the catalog server-side, so an
 * island can import it without pulling the reader into the bundle.
 */

/**
 * A comparison capacity from the catalog: a positive count, or `'unlimited'`
 * when the limit is the unlimited sentinel (`isUnlimitedLimit`, HOS-2403). The
 * sentinel itself (2147483647) is never handed out as a number to render.
 */
export type CompareCapacity = number | 'unlimited';

/** A sellable plan that compares more than the free floor (HOS-2761). */
export interface CompareUpgrade {
    readonly name: string;
    readonly capacity: CompareCapacity;
}

/**
 * Whether capacity `a` is strictly more than `b` (`undefined` counts as none).
 *
 * @param input.a - The candidate capacity.
 * @param input.b - The capacity to beat.
 * @returns `true` when `a` compares more listings than `b`.
 */
export function comparesMore({
    a,
    b
}: {
    readonly a: CompareCapacity | undefined;
    readonly b: CompareCapacity | undefined;
}): boolean {
    if (a === undefined || b === 'unlimited') return false;
    if (a === 'unlimited') return true;
    return a > (b ?? 0);
}

/**
 * The plan to advertise to a viewer who already compares `current` listings at
 * most: the first upgrade, in catalog order, that compares more. Pure, so the
 * header and the dock choose identically.
 *
 * @param input.upgrades - The catalog candidates (`ComparePlanFacts.upgrades`).
 * @param input.current - The viewer's own cap (the entitlement limit).
 * @returns The plan to advertise, or `undefined` when none compares more.
 */
export function pickCompareUpgrade({
    upgrades,
    current
}: {
    readonly upgrades: readonly CompareUpgrade[] | undefined;
    readonly current: CompareCapacity;
}): CompareUpgrade | undefined {
    return upgrades?.find((upgrade) => comparesMore({ a: upgrade.capacity, b: current }));
}
