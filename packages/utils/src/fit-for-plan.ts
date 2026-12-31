/**
 * Whether what an owner already loaded fits in the plan they are looking at (HOS-55).
 *
 * It only informs: a plan that does not fit can still be contracted. The rules are the ones the
 * server applies to units when the plan changes: one cap per family, counted over every listing
 * of the owner, units out of service included, and a plan without the cap covers none.
 *
 * @module utils/fit-for-plan
 */

/** The three things a plan caps, each one with its own cap. */
const COUNTED = ['singles', 'complexUnits', 'hotelRooms'] as const;

/** One of the things a plan caps. */
export type PlanUsageKey = (typeof COUNTED)[number];

/** How many of each thing the owner loaded, published or not. */
export type PlanUsage = Readonly<Record<PlanUsageKey, number>>;

/** The caps of a plan. An absent one is `0`; "no limit" is the catalog's own huge number. */
export type PlanUsageLimits = Readonly<Partial<Record<PlanUsageKey, number>>>;

/**
 * - `FITS`: everything loaded fits.
 * - `UNITS_WILL_BE_STORED`: a part stays published and the rest is stored.
 * - `FAMILY_NOT_COVERED`: the plan covers none of something the owner has.
 */
export type PlanFitKind = 'FITS' | 'UNITS_WILL_BE_STORED' | 'FAMILY_NOT_COVERED';

/** What {@link fitForPlan} answers. */
export interface PlanFit {
    /** The worst result among the things the owner has. */
    readonly fit: PlanFitKind;
    /** How many of each thing the plan lets be published. */
    readonly stays: PlanUsage;
    /** How many of each thing are left over. */
    readonly stored: PlanUsage;
}

/**
 * Compares what the owner loaded with the caps of a plan.
 *
 * @param input.usage - What the owner loaded. A family with nothing never affects the result
 * @param input.planLimits - The caps of the plan, as the catalog declares them
 * @returns The result, and how many stay and how many are left over of each thing
 */
export function fitForPlan({
    usage,
    planLimits
}: {
    readonly usage: PlanUsage;
    readonly planLimits: PlanUsageLimits;
}): PlanFit {
    const cap = (key: PlanUsageKey): number => Math.max(0, planLimits[key] ?? 0);
    const count = (read: (key: PlanUsageKey) => number): PlanUsage => ({
        singles: read('singles'),
        complexUnits: read('complexUnits'),
        hotelRooms: read('hotelRooms')
    });
    const stays = count((key) => Math.min(usage[key], cap(key)));
    const stored = count((key) => usage[key] - stays[key]);
    const over = COUNTED.filter((key) => stored[key] > 0);
    const fit =
        over.length === 0
            ? 'FITS'
            : over.some((key) => cap(key) === 0)
              ? 'FAMILY_NOT_COVERED'
              : 'UNITS_WILL_BE_STORED';
    return { fit, stays, stored };
}
