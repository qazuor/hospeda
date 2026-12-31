import type { AccommodationFamily } from '@repo/schemas';

/** What a plan change does to the plan: the catalog's verdict, or `CYCLE` for the same plan. */
export type PlanChangeDirection = 'UP' | 'DOWN' | 'CYCLE';

/** When a plan change applies: once a new checkout is authorized, or on the next charge date. */
export type PlanChangeTiming = 'IMMEDIATE' | 'PERIOD_END';

/** The families of both plans; `null` for the verticals whose plans have none. */
export interface PlanChangeFamilies {
    readonly fromFamily: AccommodationFamily | null;
    readonly toFamily: AccommodationFamily | null;
}

/**
 * Whether the change goes from a plan for common listings to one for complexes or hotels (HOS-55,
 * H1), whatever its direction. A plan without a family never counts.
 */
export function isCommonToUnitsChange({ fromFamily, toFamily }: PlanChangeFamilies): boolean {
    return fromFamily === 'SINGLE' && (toFamily === 'COMPLEX' || toFamily === 'HOTEL');
}

/**
 * The only place that decides when a plan change applies (HOS-55, H1). A downgrade waits for the
 * end of the paid period, except when it also changes the billing cycle or goes from a common plan
 * to one for complexes or hotels: those go through a new checkout, like every other change.
 *
 * @param input.direction - The catalog's verdict; it is not affected by the timing
 * @param input.crossesCycle - Whether the billing cycle changes too
 * @returns `PERIOD_END` for a downgrade that is queued, `IMMEDIATE` for the rest
 */
export function resolvePlanChangeTiming({
    direction,
    crossesCycle,
    ...families
}: PlanChangeFamilies & {
    readonly direction: PlanChangeDirection;
    readonly crossesCycle: boolean;
}): PlanChangeTiming {
    return direction === 'DOWN' && !crossesCycle && !isCommonToUnitsChange(families)
        ? 'PERIOD_END'
        : 'IMMEDIATE';
}
