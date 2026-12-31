/**
 * @file unit-calendar-filter.ts
 * @description Which units the calendar of a complex or hotel shows (HOS-55): all, one group or
 * one unit. Remembered while the tab stays open.
 */

import type { OwnerListedUnitGroup, OwnerUnit } from '@repo/schemas';

/** Shows every unit. */
export const ALL_UNITS = 'all';

/** The value of a group or a unit in the filter. */
export function buildFilterValue({
    kind,
    id
}: {
    readonly kind: 'group' | 'unit';
    readonly id: string;
}): string {
    return `${kind}:${id}`;
}

/** What the filter shows. */
export interface UnitFilterResult {
    /** The value in use: {@link ALL_UNITS} when the one asked for is not there any more. */
    readonly value: string;
    /** The units to show, in the owner's order. */
    readonly units: readonly OwnerUnit[];
}

/**
 * Applies the filter.
 *
 * @param input.groups - The groups of the listing with their units
 * @param input.value - The value chosen
 */
export function resolveUnitFilter({
    groups,
    value
}: {
    readonly groups: readonly OwnerListedUnitGroup[];
    readonly value: string;
}): UnitFilterResult {
    const all = groups.flatMap(({ units }) => units);
    const units = all.filter(
        ({ id, unitGroupId }) =>
            value === buildFilterValue({ kind: 'unit', id }) ||
            value === buildFilterValue({ kind: 'group', id: unitGroupId })
    );
    return units.length > 0 ? { value, units } : { value: ALL_UNITS, units: all };
}

/** Where the filter of a listing is kept. */
function storageKey({ accommodationId }: { readonly accommodationId: string }): string {
    return `hospeda:unitCalendar:filter:${accommodationId}`;
}

/** Reads the filter of this visit. Storage may be blocked: then it shows every unit. */
export function readUnitFilter({ accommodationId }: { readonly accommodationId: string }): string {
    try {
        return window.sessionStorage.getItem(storageKey({ accommodationId })) ?? ALL_UNITS;
    } catch {
        return ALL_UNITS;
    }
}

/** Keeps the filter for the rest of the visit, when storage allows it. */
export function writeUnitFilter({
    accommodationId,
    value
}: {
    readonly accommodationId: string;
    readonly value: string;
}): void {
    try {
        window.sessionStorage.setItem(storageKey({ accommodationId }), value);
    } catch {
        // The filter still works; it is only not remembered.
    }
}
