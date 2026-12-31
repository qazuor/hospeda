/**
 * @file unit-group-status.ts
 * @description The status the owner reads on each group of units (HOS-55). Pure. It decides
 * nothing about publishing: what a group still needs comes from the API.
 */

import type { OwnerListedUnitGroup } from '@repo/schemas';

/** What the group is, in the order it matters to the owner. */
export type UnitGroupStatusKind =
    /** Something is missing: none of its units can be published. */
    | 'incomplete'
    /** Every unit is out of service. */
    | 'repair'
    /** Some unit is published. */
    | 'published'
    /** None is published and the plan has no room for some of them. */
    | 'stored'
    /** None is published yet. */
    | 'draft';

/** The status of a group and the counts behind it. */
export interface UnitGroupStatus {
    readonly kind: UnitGroupStatusKind;
    readonly total: number;
    /** Published units, in service or not: each one takes a place in the plan. */
    readonly published: number;
    readonly stored: number;
    readonly inRepair: number;
    /** Whether a unit out of service still takes a place in the plan. */
    readonly repairUsesPlan: boolean;
    /** The units the owner can publish now. Empty while something is missing. */
    readonly publishableIds: readonly string[];
}

/**
 * Resolves the status of a group.
 *
 * @param input.group - The group, as `GET /units` lists it
 * @returns Its status and counts
 */
export function resolveUnitGroupStatus({
    group: { missing, units }
}: {
    readonly group: Pick<OwnerListedUnitGroup, 'missing' | 'units'>;
}): UnitGroupStatus {
    const total = units.length;
    const published = units.filter(({ status }) => status === 'PUBLISHED').length;
    const stored = units.filter(({ status }) => status === 'STORED').length;
    const repairs = units.filter(({ outOfService }) => outOfService);
    const kind: UnitGroupStatusKind =
        missing.length > 0
            ? 'incomplete'
            : total > 0 && repairs.length === total
              ? 'repair'
              : published > 0
                ? 'published'
                : stored > 0
                  ? 'stored'
                  : 'draft';
    return {
        kind,
        total,
        published,
        stored,
        inRepair: repairs.length,
        repairUsesPlan: repairs.some(({ status }) => status === 'PUBLISHED'),
        publishableIds:
            missing.length > 0
                ? []
                : units
                      .filter(({ status, outOfService }) => status === 'DRAFT' && !outOfService)
                      .map(({ id }) => id)
    };
}
