/**
 * @file unit-group-status.ts
 * @description The status the owner reads on each group of units (HOS-55), and how many units are
 * shown and take a place in the plan. Pure. It decides nothing about publishing: what a group
 * still needs comes from the API.
 */

import type { OwnerListedUnitGroup, OwnerUnit } from '@repo/schemas';

/** The facts of a unit these functions read. */
type UnitFacts = Pick<OwnerUnit, 'status' | 'outOfService'>;

/** What the group is, in the order it matters to the owner. */
export type UnitGroupStatusKind =
    /** Something is missing: none of its units can be published. */
    | 'incomplete'
    /** Every unit is out of service. */
    | 'repair'
    /** Some unit is on the public page. */
    | 'published'
    /** None is shown and the plan has no room for some of them. */
    | 'stored'
    /** None is shown yet. */
    | 'draft';

/** The status of a group and the counts behind it. A unit in repair counts only as in repair. */
export interface UnitGroupStatus {
    readonly kind: UnitGroupStatusKind;
    readonly total: number;
    /** Units on the public page. */
    readonly shown: number;
    readonly stored: number;
    readonly inRepair: number;
    /** The units the owner can publish now. Empty while something is missing. */
    readonly publishableIds: readonly string[];
}

/** Whether a unit is offered on the public page, once the listing is published. */
function isOperative({ status, outOfService }: UnitFacts): boolean {
    return status === 'PUBLISHED' && !outOfService;
}

/**
 * Counts the units the public page shows: published and in service, in a published listing.
 *
 * @param input.units - The units
 * @param input.publicationStatus - The status of the listing
 */
export function countShownUnits({
    units,
    publicationStatus
}: {
    readonly units: readonly UnitFacts[];
    readonly publicationStatus: string;
}): number {
    return publicationStatus === 'PUBLISHED' ? units.filter(isOperative).length : 0;
}

/**
 * Lists the units that must all be taken for a day of the calendar to be full (HOS-4104): the ones
 * the public page offers, or, while the listing is not published, every one in service.
 *
 * @param input.units - The units
 * @param input.publicationStatus - The status of the listing
 */
export function listRentableUnits<TUnit extends UnitFacts>({
    units,
    publicationStatus
}: {
    readonly units: readonly TUnit[];
    readonly publicationStatus: string;
}): readonly TUnit[] {
    return units.filter(
        publicationStatus === 'PUBLISHED' ? isOperative : ({ outOfService }) => !outOfService
    );
}

/** How many units of one listing take a place in the plan, and how many of them are in repair. */
export interface PlanUse {
    readonly total: number;
    readonly inRepair: number;
}

/**
 * Tells how much of the count of the API belongs to this listing, to explain it. The API counts
 * the published units of a published listing, in service or not, and those of one taken down by
 * billing only when all of them are in repair.
 * It repeats the condition of `usesCap` in `accommodationUnit.model.ts` (`@repo/db`): change both.
 * Not the archived case of it: the editor does not know what a listing was archived from.
 *
 * @param input.units - Every unit of the listing
 * @param input.publicationStatus - The status of the listing
 */
export function resolvePlanUse({
    units,
    publicationStatus
}: {
    readonly units: readonly UnitFacts[];
    readonly publicationStatus: string;
}): PlanUse {
    const isCounted =
        publicationStatus === 'PUBLISHED' ||
        (publicationStatus === 'UNPUBLISHED_BY_BILLING' && !units.some(isOperative));
    const counted = isCounted ? units.filter(({ status }) => status === 'PUBLISHED') : [];
    return {
        total: counted.length,
        inRepair: counted.filter(({ outOfService }) => outOfService).length
    };
}

/**
 * Resolves the status of a group.
 *
 * @param input.group - The group, as `GET /units` lists it
 * @param input.publicationStatus - The status of the listing: nothing is shown unless published
 * @returns Its status and counts
 */
export function resolveUnitGroupStatus({
    group: { missing, units },
    publicationStatus
}: {
    readonly group: Pick<OwnerListedUnitGroup, 'missing' | 'units'>;
    readonly publicationStatus: string;
}): UnitGroupStatus {
    const total = units.length;
    const shown = countShownUnits({ units, publicationStatus });
    const inService = units.filter(({ outOfService }) => !outOfService);
    const stored = inService.filter(({ status }) => status === 'STORED').length;
    const inRepair = total - inService.length;
    const kind: UnitGroupStatusKind =
        missing.length > 0
            ? 'incomplete'
            : total > 0 && inRepair === total
              ? 'repair'
              : shown > 0
                ? 'published'
                : stored > 0
                  ? 'stored'
                  : 'draft';
    return {
        kind,
        total,
        shown,
        stored,
        inRepair,
        publishableIds:
            missing.length > 0
                ? []
                : inService.filter(({ status }) => status === 'DRAFT').map(({ id }) => id)
    };
}
