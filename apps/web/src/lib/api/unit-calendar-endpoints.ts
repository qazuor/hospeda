/**
 * The external calendars of one unit of a complex or hotel (HOS-55): the same methods as
 * `accommodationCalendarSyncApi` and `accommodationCalendarExportApi`, over the routes of the unit,
 * so a panel chooses its client once. Beside `unit-endpoints.ts`, outside the oversized
 * `endpoints-protected.ts`.
 *
 * @module lib/api/unit-calendar-endpoints
 */
import { apiClient } from './client';
import type {
    accommodationCalendarExportApi,
    accommodationCalendarSyncApi,
    CalendarProviderConnectionStatus
} from './endpoints-protected';
import type { ApiResult } from './types';

/** These requests read the other calendar before they answer, so they get more than 10s. */
const SYNC_TIMEOUT_MS = 30_000;

type CommonSyncApi = typeof accommodationCalendarSyncApi;

/** `GET /units/calendar-sync/status`, with its dates as they travel. */
interface UnitStatusList {
    readonly units: readonly {
        readonly unitId: string;
        readonly connections: readonly CalendarProviderConnectionStatus[];
    }[];
}

/** What the sync panel needs from a client, for a listing or for a unit. */
export interface CalendarSyncClient
    extends Pick<
        CommonSyncApi,
        | 'connectGoogle'
        | 'connectIcal'
        | 'status'
        | 'sync'
        | 'googleCalendars'
        | 'selectGoogleCalendar'
    > {
    disconnect(
        input: Parameters<CommonSyncApi['disconnect']>[0] & {
            /** Also deletes the dates that came from it, from today on. Only a unit takes it. */
            readonly purgeFuture?: boolean;
        }
    ): Promise<ApiResult<{ readonly disconnected: boolean }>>;
}

/** What the export block needs from a client, for a listing or for a unit. */
export type CalendarExportClient = typeof accommodationCalendarExportApi;

/** The address of one unit. `id` is the listing, as in the common client. */
function unitPath({ id, unitId }: { readonly id: string; readonly unitId: string }): string {
    return `/api/v1/protected/accommodations/${encodeURIComponent(id)}/units/${encodeURIComponent(unitId)}`;
}

/**
 * The sync client of one unit.
 *
 * @param input.unitId - The unit. The listing goes in each call, as in the common client
 */
export function createUnitCalendarSyncApi({
    unitId
}: {
    readonly unitId: string;
}): CalendarSyncClient {
    return {
        connectGoogle({ id, returnTo }) {
            return apiClient.postProtected({
                path: `${unitPath({ id, unitId })}/calendar-sync/google/connect`,
                body: returnTo ? { returnTo } : {}
            });
        },
        connectIcal({ id, provider, feedUrl }) {
            return apiClient.postProtected({
                path: `${unitPath({ id, unitId })}/calendar-sync/connect-ical`,
                body: { provider, feedUrl },
                timeoutMs: SYNC_TIMEOUT_MS
            });
        },
        /** The API answers every unit in one read. One that is not there has no connections. */
        async status({ id }) {
            const result = await apiClient.getProtected<UnitStatusList>({
                path: `/api/v1/protected/accommodations/${encodeURIComponent(id)}/units/calendar-sync/status`
            });
            if (!result.ok) return result;
            const unit = result.data.units.find((one) => one.unitId === unitId);
            return { ok: true, data: { connections: unit?.connections ?? [] } };
        },
        sync({ id, provider }) {
            return apiClient.postProtected({
                path: `${unitPath({ id, unitId })}/calendar-sync`,
                body: provider ? { provider } : {},
                timeoutMs: SYNC_TIMEOUT_MS
            });
        },
        googleCalendars({ id }) {
            return apiClient.getProtected({
                path: `${unitPath({ id, unitId })}/calendar-sync/google/calendars`
            });
        },
        selectGoogleCalendar({ id, calendarId, eventScope }) {
            return apiClient.put({
                path: `${unitPath({ id, unitId })}/calendar-sync/google/calendar`,
                body: eventScope ? { calendarId, eventScope } : { calendarId },
                timeoutMs: SYNC_TIMEOUT_MS
            });
        },
        disconnect({ id, provider = 'google', purgeFuture = false }) {
            return apiClient.delete({
                path: `${unitPath({ id, unitId })}/calendar-sync/${provider}?purgeFuture=${purgeFuture}`
            });
        }
    };
}

/**
 * The export client of one unit.
 *
 * @param input.unitId - The unit. The listing goes in each call, as in the common client
 */
export function createUnitCalendarExportApi({
    unitId
}: {
    readonly unitId: string;
}): CalendarExportClient {
    const path = ({ id }: { readonly id: string }): string =>
        `${unitPath({ id, unitId })}/calendar-export`;
    return {
        status: ({ id }) => apiClient.getProtected({ path: path({ id }) }),
        issue: ({ id }) => apiClient.postProtected({ path: path({ id }), body: {} }),
        revoke: ({ id }) => apiClient.delete({ path: path({ id }) })
    };
}
