/**
 * @file get-listing-units.ts
 * @description The units of a complex or hotel in `get_listing` (HOS-4129): what
 * kind of listing it is, its unit groups with their price, what each one still
 * lacks, and how much of the plan is in use. A common listing adds nothing.
 *
 * - **Read only, and only here.** The write tools answer with
 *   `readOwnListingDetail`, which does not carry these fields, so none of them can
 *   be mistaken for an input.
 * - **No rule lives here.** What a group lacks comes from the units reader of the
 *   panel, and the places in use from the count publishing checks the cap with.
 * - **A unit has no data of its own.** Price, capacity and photos belong to its
 *   group, so what the group lacks is what each of its units lacks.
 * - **A failed read is `null`**, never zero units.
 * - The caller has already passed the get-own gate.
 */

import type { Locale } from '@repo/i18n';
import type {
    Accommodation,
    OwnerListedUnitGroup,
    OwnerUnit,
    UnitNoun,
    UnitSaleMode
} from '@repo/schemas';
import { type Actor, readAccommodationFamily } from '@repo/service-core';
import type { UnitFamily } from '../../../../../../packages/verticals/src/publication/unit-publication-types';
import {
    toOwnerListedUnitGroup,
    unitReadService,
    unitResult
} from '../../../routes/accommodation/protected/units/unit-routes.shared';
import { apiLogger } from '../../../utils/logger';
import { readUnitUsage, type UnitUsage } from '../plan/unit-caps';
import { MCP_RESULT_MAX_CHARS, measureResultChars } from '../response-budget';
import { wrapUntrustedText } from '../untrusted-data';

/** How many units there are, by state. */
export interface UnitCounts {
    /** All of them. */
    readonly total: number;
    /** Published with the listing. */
    readonly published: number;
    /** Not published. */
    readonly draft: number;
    /** Hidden because the plan does not cover them. */
    readonly stored: number;
    /** In repair, whatever their state: guests do not see them. Counted above too. */
    readonly outOfService: number;
}

/** A set of identical units: one kind of cabin or room. */
export interface ListingUnitGroup {
    /** The owner's name for it, inside the untrusted-data envelope. */
    readonly name: string;
    /** `UNIT`: the whole unit is sold. `BED`: each bed is, and the price is per bed. */
    readonly soldBy: UnitSaleMode;
    /** Its units by state. */
    readonly units: UnitCounts;
    /** People per unit; `null` when not answered. */
    readonly capacity: number | null;
    /** Price per night in whole currency units; `null` when not answered. */
    readonly price: number | null;
    /** Currency of the price. */
    readonly currency: string;
    /** What the group, and so each of its units, lacks to be published. Empty when nothing. */
    readonly missing: readonly string[];
}

/** What a complex or hotel works out from its units. None of it can be edited. */
export interface CalculatedFromUnits {
    /** The lowest price of its units ("Desde"); `null` when none has one. */
    readonly price: number | null;
    /** Currency of the price. */
    readonly currency: string | null;
    /** People in its largest unit, never the sum. */
    readonly capacity: number | null;
    /** What the model must know about them. */
    readonly note: string;
}

/** Fields `get_listing` adds for a complex or hotel. */
export interface ListingUnits {
    /** `COMPLEX` or `HOTEL`. */
    readonly family: UnitFamily;
    /** The word the owner uses for the units. */
    readonly unitNoun: UnitNoun | null;
    /** All the groups and units of the listing, the omitted ones included; `null` when unread. */
    readonly unitTotals: (UnitCounts & { readonly groups: number }) | null;
    /** The groups in the owner's order; `null` when unread. */
    readonly unitGroups: readonly ListingUnitGroup[] | null;
    /** Groups left out of `unitGroups` to fit the answer; present only when some were. */
    readonly unitGroupsOmitted?: number;
    /** Says that groups were left out; present with `unitGroupsOmitted`. */
    readonly unitGroupsNote?: string;
    /**
     * Places of the plan in use over ALL the owner's listings of the family. Absent when
     * the plan stores no cap; `null` when unread.
     */
    readonly unitUsage?: UnitUsage | null;
    /** What the listing shows as its own price and capacity. */
    readonly calculatedFromUnits: CalculatedFromUnits;
}

/** What the units of a listing lack, for `publishReadiness`. */
export interface UnitsReadiness {
    /** Groups that lack something, the omitted ones included. */
    readonly incompleteGroups: number;
    /** Units of those groups: none can be published. */
    readonly unitsInIncompleteGroups: number;
    /** Units in repair: they can be published, and guests do not see them. */
    readonly unitsOutOfService: number;
}

/** What the model is told about the calculated values. */
export const CALCULATED_FROM_UNITS_NOTE =
    'Calculated from the units: the price is the lowest one ("Desde") and the capacity is that of the largest unit, not a sum. While the listing is published only units that are published and in service count, so a group in draft or in repair may be cheaper or larger. They cannot be edited on the listing: change the unit groups in the panel.';

/** Counts units by state. */
function countUnits({ units }: { readonly units: readonly OwnerUnit[] }): UnitCounts {
    const inStatus = (status: OwnerUnit['status']) =>
        units.filter((unit) => unit.status === status).length;
    return {
        total: units.length,
        published: inStatus('PUBLISHED'),
        draft: inStatus('DRAFT'),
        stored: inStatus('STORED'),
        outOfService: units.filter(({ outOfService }) => outOfService).length
    };
}

/** A group as the tool tells it. */
function toListingUnitGroup(group: OwnerListedUnitGroup): ListingUnitGroup {
    return {
        name: wrapUntrustedText({ text: group.name, source: 'unit_name' }),
        soldBy: group.saleMode,
        units: countUnits({ units: group.units }),
        capacity: group.capacity,
        price: group.price,
        currency: group.currency,
        missing: group.missing
    };
}

/** Reads the word and the groups; `null` (and logged) when they cannot be read. */
async function readGroups(input: { readonly actor: Actor; readonly accommodationId: string }) {
    try {
        const { unitNoun, groups } = unitResult(await unitReadService.list(input));
        return { unitNoun, groups: groups.map(toOwnerListedUnitGroup) };
    } catch (error) {
        apiLogger.warn(
            {
                accommodationId: input.accommodationId,
                error: error instanceof Error ? error.message : String(error)
            },
            'get_listing could not read the units; they are left null'
        );
        return null;
    }
}

/**
 * Reads the units of an owned complex or hotel for `get_listing`.
 *
 * @param input.actor - The owner
 * @param input.row - The accommodation the get-own gate admitted
 * @param input.locale - The caller's locale
 * @returns The fields to add and what the units lack (`null` when unread), or `undefined`
 *   for a common listing, with no read
 */
export async function readListingUnits({
    actor,
    row,
    locale
}: {
    readonly actor: Actor;
    readonly row: Accommodation;
    readonly locale: Locale;
}): Promise<
    { readonly fields: ListingUnits; readonly readiness: UnitsReadiness | null } | undefined
> {
    const family = readAccommodationFamily(row);
    if (family === 'SINGLE') return undefined;

    const [read, unitUsage] = await Promise.all([
        readGroups({ actor, accommodationId: row.id }),
        readUnitUsage({ ownerId: row.ownerId, family, locale })
    ]);
    const incomplete = read?.groups.filter(({ missing }) => missing.length > 0) ?? [];
    const totals = read && countUnits({ units: read.groups.flatMap(({ units }) => units) });
    return {
        fields: {
            family,
            unitNoun: read?.unitNoun ?? null,
            unitTotals: read && totals && { groups: read.groups.length, ...totals },
            unitGroups: read ? read.groups.map(toListingUnitGroup) : null,
            ...(unitUsage === undefined ? {} : { unitUsage }),
            calculatedFromUnits: {
                price: row.price?.price ?? null,
                currency: row.price?.currency ?? null,
                capacity: row.extraInfo?.capacity ?? null,
                note: CALCULATED_FROM_UNITS_NOTE
            }
        },
        readiness: totals && {
            incompleteGroups: incomplete.length,
            unitsInIncompleteGroups: incomplete.reduce((sum, { units }) => sum + units.length, 0),
            unitsOutOfService: totals.outOfService
        }
    };
}

/**
 * Fits the detail of a complex or hotel to the response budget by leaving out its last
 * groups. It always says how many were left out and that the totals count them. An
 * answer without groups, or that fits, comes back as it is.
 *
 * @param input.detail - The whole `get_listing` answer
 * @param input.maxChars - The budget; defaults to {@link MCP_RESULT_MAX_CHARS}
 */
export function fitUnitGroupsToBudget<TDetail extends object>({
    detail,
    maxChars = MCP_RESULT_MAX_CHARS
}: {
    readonly detail: TDetail & Partial<ListingUnits>;
    readonly maxChars?: number;
}): TDetail & Partial<ListingUnits> {
    const groups = detail.unitGroups;
    if (!groups || measureResultChars({ value: detail }) <= maxChars) return detail;
    const cutTo = (kept: number) => ({
        ...detail,
        unitGroups: groups.slice(0, kept),
        unitGroupsOmitted: groups.length - kept,
        unitGroupsNote: `Only ${kept} of the ${groups.length} unit groups are listed, to fit the answer. The listing has all of them: unitTotals and publishReadiness count every group. Say so, and point to the panel for the rest.`
    });
    let kept = groups.length - 1;
    while (kept > 0 && measureResultChars({ value: cutTo(kept) }) > maxChars) kept -= 1;
    return cutTo(Math.max(0, kept));
}
