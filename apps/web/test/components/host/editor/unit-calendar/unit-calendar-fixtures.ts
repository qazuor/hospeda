/**
 * @file unit-calendar-fixtures.ts
 * @description The complex the tests of the calendar of units share (HOS-55): `Coral 1` to
 * `Coral 11`, and `Loft`.
 */

import {
    LimitKeyEnum,
    listOccupancyNights,
    OccupancySourceEnum,
    type OwnerUnits,
    OwnerUnitsSchema
} from '@repo/schemas';

export const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const LISTING = id(900);
export const PATH = `/api/v1/protected/accommodations/${LISTING}`;
const { MANUAL } = OccupancySourceEnum;

/** A group whose units are `<name> 1`, `<name> 2`…, all published. */
export const group = (
    n: number,
    name: string,
    unitCount: number
): OwnerUnits['groups'][number] => ({
    id: id(n),
    name,
    description: null,
    saleMode: 'UNIT',
    bathroomKind: 'PRIVATE',
    price: 70_000,
    currency: 'ARS' as OwnerUnits['groups'][number]['currency'],
    capacity: 4,
    bedrooms: 1,
    bathrooms: 1,
    beds: [],
    areaM2: null,
    sortOrder: n,
    version: 1,
    amenityIds: [],
    units: Array.from({ length: unitCount }, (_, index) => ({
        id: id(n * 100 + index + 1),
        unitGroupId: id(n),
        name: unitCount === 1 ? name : `${name} ${index + 1}`,
        status: 'PUBLISHED',
        outOfService: false,
        sortOrder: index
    })),
    coverUrl: null,
    missing: []
});

/** `Coral 1` to `Coral 11`, and `Loft`. */
export const TWELVE = [group(1, 'Coral', 11), group(2, 'Loft', 1)];
export const coral = (n: number): string => id(100 + n);
export const LOFT = id(201);

export interface Stay {
    readonly unitId: string;
    readonly from: string;
    readonly to: string;
    readonly source?: OccupancySourceEnum;
    readonly note?: string;
}

/** The nights of some stays, as the API lists them. */
export const nightsOf = (stays: readonly Stay[]) =>
    stays.flatMap(({ unitId, from, to, source = MANUAL, note = null }) =>
        listOccupancyNights({ from, to }).map((date) => ({
            id: id(1),
            accommodationId: LISTING,
            unitId,
            date,
            isBlocked: true,
            source,
            externalEventId: source === MANUAL ? null : `event-${from}`,
            eventTitle: null,
            note,
            createdById: id(1),
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z'
        }))
    );

/** One night of the first `count` Corals on 10 January. */
export const tenth = (count: number): Stay[] =>
    Array.from({ length: count }, (_, index) => ({
        unitId: coral(index + 1),
        from: '2026-01-10',
        to: '2026-01-11'
    }));

/** Where the calendars of every unit are read from. */
export const CALENDARS_PATH = `${PATH}/units/calendar-sync/status`;

/** What `GET /units/calendar-sync/status` answers when nothing is connected. */
export const noCalendars = (): Response => Response.json({ success: true, data: { units: [] } });

/** What `GET /units` answers. */
export const unitsOf = (groups: OwnerUnits['groups']): OwnerUnits =>
    OwnerUnitsSchema.parse({
        unitNoun: 'CABIN',
        plannedUnitCount: null,
        groups,
        usage: { limitKey: LimitKeyEnum.MAX_COMPLEX_UNITS, published: 12, max: null }
    });

/** Whether the plan connects calendars. It lives here so a mock of the plan can import it alone. */
export const plan = { canSync: true };

/** What replaces `@/hooks/useMyEntitlements`. */
export const planMock = {
    useMyEntitlements: () => ({ has: () => plan.canSync, isLoading: false, error: null })
};
