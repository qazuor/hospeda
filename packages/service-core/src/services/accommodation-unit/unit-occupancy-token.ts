/**
 * What the owner is shown, and has to confirm, before a deletion takes future bookings with it
 * (HOS-4475). Pure functions: nothing here is stored.
 *
 * @module services/accommodation-unit/unit-occupancy-token
 */
import { createHash } from 'node:crypto';
import type { UnitOccupiedDay } from '@repo/db';
import {
    type FutureOccupancyRange,
    MAX_FUTURE_OCCUPANCY_RANGES,
    type UnitFutureOccupancyDetails
} from '@repo/schemas';

const DAY_MS = 86_400_000;

/** The calendar day after another one. Pure date arithmetic, in UTC: no time zone moves it. */
const dayAfter = (date: string): string =>
    new Date(Date.parse(`${date}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10);

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Digests the future occupancy of what is being deleted. The same days give the same digest in any
 * order; one more, one less or another source gives a different one.
 *
 * @param input.deletedId - The unit or the group. Its digest is of no use to delete another thing
 * @param input.days - The occupied days
 * @returns SHA-256, in lower case hexadecimal
 */
export function buildUnitOccupancyToken({
    deletedId,
    days
}: {
    readonly deletedId: string;
    readonly days: readonly UnitOccupiedDay[];
}): string {
    const lines = days.map(({ unitId, date, source }) => `${unitId}|${date}|${source}`).sort();
    return createHash('sha256')
        .update([deletedId, ...lines].join('\n'))
        .digest('hex');
}

/**
 * Describes the future occupancy as the public `details` of `UNIT_HAS_FUTURE_OCCUPANCY`: runs of
 * consecutive nights of one unit from one source, by date. Never anything of the guest.
 *
 * @param input.deletedId - The unit or the group
 * @param input.days - The occupied days
 * @param input.unitNames - The name of each unit, by id
 */
export function describeFutureOccupancy({
    deletedId,
    days,
    unitNames
}: {
    readonly deletedId: string;
    readonly days: readonly UnitOccupiedDay[];
    readonly unitNames: ReadonlyMap<string, string>;
}): UnitFutureOccupancyDetails {
    const ordered = [...days].sort(
        (a, b) =>
            compare(a.unitId, b.unitId) || compare(a.source, b.source) || compare(a.date, b.date)
    );
    const ranges: FutureOccupancyRange[] = [];
    for (const { unitId, date, source } of ordered) {
        const last = ranges.at(-1);
        if (last?.unitId === unitId && last.source === source && last.to === date) {
            last.to = dayAfter(date);
            continue;
        }
        ranges.push({
            unitId,
            name: unitNames.get(unitId) ?? '',
            source,
            from: date,
            to: dayAfter(date)
        });
    }
    ranges.sort(
        (a, b) =>
            compare(a.from, b.from) ||
            compare(a.name, b.name) ||
            compare(a.unitId, b.unitId) ||
            compare(a.source, b.source)
    );
    return {
        ranges: ranges.slice(0, MAX_FUTURE_OCCUPANCY_RANGES),
        total: ranges.length,
        occupancyToken: buildUnitOccupancyToken({ deletedId, days })
    };
}
