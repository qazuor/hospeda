/**
 * The card of the units over the real requests: only `fetch` and the navigation are replaced
 * (HOS-55). Every answer goes through the schema of the API.
 */

import {
    LimitKeyEnum,
    OwnerListedUnitGroupSchema,
    type OwnerUnit,
    OwnerUnitSchema,
    OwnerUnitsSchema,
    OwnerUnitVisibilitySchema,
    UnitCalendarSyncStatusListResponseSchema,
    UnitFutureOccupancyDetailsSchema
} from '@repo/schemas';
import { render } from '@testing-library/react';
import { vi } from 'vitest';
import { UnitRows, type UnitRowsProps } from '@/components/host/editor/units/UnitRows.client';

export const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const LISTING = id(900);
export const GROUP = id(1);
const PATH = `/api/v1/protected/accommodations/${LISTING}`;

export const LIST = 'GET /units';
export const CALENDARS = 'GET /units/calendar-sync/status';
export const VISIBILITY = 'POST /units/visibility';
export const ADD = `POST /unit-groups/${GROUP}/units`;
export const READ_LISTING = 'GET ';
export const UNPUBLISH = 'POST /unpublish';
export const patch = (n: number): string => `PATCH /units/${id(n)}`;
/** The deletion of a unit alone: refused when its group would go with it. */
export const remove = (n: number, token?: string): string =>
    `DELETE /units/${id(n)}?keepGroup=true${token ? `&occupancyToken=${token}` : ''}`;
/** The deletion of a unit and of its group, once the owner was told. */
export const removeGroup = (n: number, token?: string): string =>
    `DELETE /units/${id(n)}${token ? `?occupancyToken=${token}` : ''}`;

/** "Coral 1", published. */
export function unit(n: number, changes: Partial<OwnerUnit> = {}): OwnerUnit {
    return OwnerUnitSchema.parse({
        id: id(10 + n),
        unitGroupId: GROUP,
        name: `Coral ${n}`,
        status: 'PUBLISHED',
        outOfService: false,
        sortOrder: n - 1,
        ...changes
    });
}

export const ok = (data: unknown) => () => Response.json({ success: true, data });
export const fail =
    (status: number, code: string, details?: unknown, reason = code) =>
    () =>
        Response.json(
            { success: false, error: { code, reason, message: 'x', details } },
            { status }
        );
export const offline = (): never => {
    throw new TypeError('Failed to fetch');
};

const group = (units: readonly OwnerUnit[]) =>
    OwnerListedUnitGroupSchema.parse({
        id: GROUP,
        name: 'Coral',
        description: null,
        saleMode: 'UNIT',
        bathroomKind: 'PRIVATE',
        price: 70_000,
        currency: 'ARS',
        capacity: 4,
        bedrooms: 2,
        bathrooms: 1,
        beds: [],
        areaM2: null,
        sortOrder: 0,
        version: 3,
        amenityIds: [],
        units,
        coverUrl: null,
        missing: []
    });
const usage = { limitKey: LimitKeyEnum.MAX_COMPLEX_UNITS, published: 2, max: 8 };
/** `GET /units`. Without units, the group is not there either. */
export const listed = (units: readonly OwnerUnit[]) =>
    ok(
        OwnerUnitsSchema.parse({
            unitNoun: 'CABIN',
            plannedUnitCount: null,
            groups: units.length > 0 ? [group(units)] : [],
            usage
        })
    );
export const changed = (units: readonly OwnerUnit[]) =>
    ok(OwnerUnitVisibilitySchema.parse({ groups: [group(units)], usage }));

/** The calendars of `Coral 1`. */
export const calendars = (
    ...connections: readonly {
        provider: string;
        connected?: boolean;
        choose?: boolean;
        status?: 'OK' | 'PENDING' | 'ERROR';
    }[]
) =>
    ok(
        UnitCalendarSyncStatusListResponseSchema.parse({
            units: [
                {
                    unitId: id(11),
                    connections: connections.map(
                        ({ provider, connected = true, choose, status = 'OK' }) => ({
                            provider,
                            connected,
                            lastSyncAt: status === 'PENDING' ? null : '2026-12-30T12:00:00.000Z',
                            lastSyncStatus: status,
                            lastErrorMessage: null,
                            ...(choose ? { needsCalendarSelection: true } : {})
                        })
                    )
                }
            ]
        })
    );

/** The refusal of a unit with dates taken ahead. */
export const taken = ({
    token,
    stays,
    total = stays.length
}: {
    readonly token: string;
    readonly stays: readonly (readonly [from: string, to: string])[];
    readonly total?: number;
}) =>
    fail(
        409,
        'UNIT_HAS_FUTURE_OCCUPANCY',
        UnitFutureOccupancyDetailsSchema.parse({
            ranges: stays.map(([from, to]) => ({
                unitId: id(11),
                name: 'Coral 1',
                source: 'AIRBNB',
                from,
                to
            })),
            total,
            occupancyToken: token
        })
    );

type Answer = () => Response | Promise<Response>;

/** Replaces `fetch`: `answers['METHOD /path']`, under the listing. The rest is a 404. */
export function startApi() {
    const answers: Record<string, Answer> = {};
    const keyOf = (url: unknown, init?: RequestInit): string => {
        const [, path] = String(url).split(PATH);
        return `${init?.method ?? 'GET'} ${path ?? String(url)}`;
    };
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) =>
        (answers[keyOf(url, init)] ?? fail(404, 'NOT_FOUND'))()
    );
    vi.stubGlobal('fetch', fetchMock);
    return {
        answers,
        /** The bodies sent to `METHOD /path`. */
        sent: (key: string): unknown[] =>
            fetchMock.mock.calls
                .filter(([url, init]) => keyOf(url, init) === key)
                .map(([, init]) => JSON.parse(String(init?.body ?? 'null')))
    };
}

export function renderRows(units: readonly OwnerUnit[], props: Partial<UnitRowsProps> = {}) {
    return render(
        <UnitRows
            locale="es"
            accommodationId={LISTING}
            family="COMPLEX"
            unitNoun="CABIN"
            groupId={GROUP}
            initialUnits={units}
            publicationStatus="PUBLISHED"
            isPhotoBusy={false}
            onWorkChange={() => {}}
            {...props}
        />
    );
}
