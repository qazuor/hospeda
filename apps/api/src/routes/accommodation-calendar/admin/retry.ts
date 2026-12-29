/**
 * POST /api/v1/admin/accommodation-calendars/{accommodationId}/sync (HOS-3819, AC-F7b-7.3/7.4).
 *
 * The panel's Reintentar over a connection with error: the same service choice the
 * host's own sync button uses (`google` → Google OAuth, anything else → the iCal
 * feed), with the answer reduced to the outcome and the failure kind. The free-text
 * `message` and `reason` of `CalendarSyncResultSchema` never reach the panel: they
 * can carry the secret iCal address. The sync services never throw for operational
 * failures, so an error answers 200 with `status: 'error'`.
 *
 * A connection that does not exist answers 404; a soft-disconnected one 409.
 * A small per-user budget keeps a frustrated operator from hammering the providers.
 *
 * @module routes/accommodation-calendar/admin/retry
 */
import { accommodationCalendarSyncModel, accommodationModel } from '@repo/db';
import {
    AccommodationIdSchema,
    type AdminCalendarRetryResult,
    AdminCalendarRetryResultSchema,
    type CalendarProviderToken,
    type CalendarSyncResult,
    OccupancySourceEnum,
    PermissionEnum,
    ServiceErrorCode,
    SyncCalendarBodySchema
} from '@repo/schemas';
import { ServiceError } from '@repo/service-core';
import type { Context } from 'hono';
import { createSlidingWindowPerUserRateLimit } from '../../../middlewares/rate-limit';
import { syncAccommodationCalendar } from '../../../services/google-calendar/google-calendar-sync.service';
import { syncAccommodationIcalCalendar } from '../../../services/ical-calendar/ical-calendar-sync.service';
import type { IcalProvider } from '../../../services/ical-calendar/ical-credential.repository';
import { createAdminRoute } from '../../../utils/route-factory';

/** Per-operator budget: syncs hit Google or the feed's host, so they are not free. */
const retryRateLimit = createSlidingWindowPerUserRateLimit({
    windowMs: 60_000,
    max: 6,
    keyPrefix: 'adm:calendar:retry'
});

/** Maps the public provider token to the stored provider of its connection row. */
const PROVIDER_BY_TOKEN: Record<CalendarProviderToken, OccupancySourceEnum> = {
    google: OccupancySourceEnum.GOOGLE_CALENDAR,
    airbnb: OccupancySourceEnum.AIRBNB,
    booking: OccupancySourceEnum.BOOKING,
    other: OccupancySourceEnum.OTHER
};

/** The iCal provider a non-Google token names. */
const ICAL_PROVIDER_BY_TOKEN: Record<'airbnb' | 'booking' | 'other', IcalProvider> = {
    airbnb: OccupancySourceEnum.AIRBNB,
    booking: OccupancySourceEnum.BOOKING,
    other: OccupancySourceEnum.OTHER
};

/** Cuts the free text the sync services may attach, keeping the outcome and the kind. */
function toAdminRetryResult(result: CalendarSyncResult): AdminCalendarRetryResult {
    if (result.status === 'error') {
        return { status: 'error', kind: result.kind };
    }
    return { status: result.status };
}

/**
 * Runs one sync now for the connection the body's `provider` names (default
 * `google`), with `ACCOMMODATION_UPDATE_ANY`. The result is the connection's new
 * state for the row the operator is looking at.
 */
export const adminRetryAccommodationCalendarRoute = createAdminRoute({
    method: 'post',
    path: '/{accommodationId}/sync',
    summary: 'Retry a calendar sync (admin)',
    description:
        "Runs the same sync the host's own button runs for the given provider and answers " +
        'the outcome only: ok, skipped, or error with its kind. No provider message is ' +
        'returned. A missing connection answers 404, an inactive one 409.',
    tags: ['Accommodations'],
    requiredPermissions: [PermissionEnum.ACCOMMODATION_UPDATE_ANY],
    audit: { entity: 'accommodation-calendars', action: 'sync', targetParam: 'accommodationId' },
    requestParams: {
        accommodationId: AccommodationIdSchema
    },
    requestBody: SyncCalendarBodySchema,
    responseSchema: AdminCalendarRetryResultSchema,
    // A retry answers 200, not the factory's POST default 201: the operator
    // pressed a button, nothing was created (revision 1, I5).
    successStatusCode: 200,
    handler: async (
        _ctx: Context,
        params: Record<string, unknown>,
        body: Record<string, unknown>
    ): Promise<AdminCalendarRetryResult> => {
        const accommodationId = params.accommodationId as string;
        const providerToken = (body as { provider?: CalendarProviderToken }).provider ?? 'google';
        const provider = PROVIDER_BY_TOKEN[providerToken];

        // Existence and state before touching any provider (HOS-3819): the same
        // row the list shows is the one that must answer for both refusals. A
        // connection the list hides — its accommodation is gone, or it only
        // waits for its remote deletion (revision 1, M6) — does not exist for
        // the panel either, so it answers 404, never a sync.
        // `unitId: null` is the listing's own connection: the body names no unit, so
        // the connection of one unit (HOS-55) answers 404 instead of a guess.
        const connection = await accommodationCalendarSyncModel.findByAccommodationAndProvider({
            accommodationId,
            unitId: null,
            provider
        });
        if (!connection) {
            throw new ServiceError(
                ServiceErrorCode.NOT_FOUND,
                'Calendar connection not found for this provider',
                undefined,
                'CALENDAR_CONNECTION_NOT_FOUND'
            );
        }
        const accommodation = await accommodationModel.findById(accommodationId);
        if (!accommodation || accommodation.deletedAt) {
            throw new ServiceError(
                ServiceErrorCode.NOT_FOUND,
                'Accommodation not found',
                undefined,
                'ACCOMMODATION_NOT_FOUND'
            );
        }
        if (connection.remoteDeletionPendingAt) {
            throw new ServiceError(
                ServiceErrorCode.NOT_FOUND,
                'Calendar connection is waiting for its remote deletion',
                undefined,
                'CALENDAR_CONNECTION_NOT_FOUND'
            );
        }
        if (!connection.isActive) {
            throw new ServiceError(
                ServiceErrorCode.CALENDAR_CONNECTION_INACTIVE,
                'Calendar connection is inactive',
                undefined,
                'CALENDAR_CONNECTION_INACTIVE'
            );
        }

        const result =
            providerToken === 'google'
                ? await syncAccommodationCalendar({ accommodationId, unitId: null })
                : await syncAccommodationIcalCalendar({
                      accommodationId,
                      unitId: null,
                      provider: ICAL_PROVIDER_BY_TOKEN[providerToken]
                  });
        return toAdminRetryResult(result);
    },
    options: {
        middlewares: [retryRateLimit]
    }
});
