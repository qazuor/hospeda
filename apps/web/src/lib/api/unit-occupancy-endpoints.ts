/**
 * Marks and frees by hand the nights of the units of a complex or hotel (HOS-55). Beside
 * `unit-endpoints.ts`, outside the oversized `endpoints-protected.ts`.
 *
 * A request is sent once and never again by itself: without an answer nobody knows whether the
 * change was made, so the caller reads the calendar again.
 *
 * @module lib/api/unit-occupancy-endpoints
 */
import {
    type AccommodationOccupancy,
    listOccupancyNights,
    MAX_OCCUPANCY_BATCH_NIGHTS,
    type UnitOccupancyBatchHttpBody
} from '@repo/schemas';
import { apiClient } from './client';
import type { ApiResult } from './types';

/** A request may write 20,000 rows under a lock, so it gets more than the default 10s. */
const BATCH_TIMEOUT_MS = 30_000;

/** What those units have in the range afterwards, from any origin. */
export interface UnitOccupancyChange {
    readonly occupancy: readonly AccommodationOccupancy[];
}

/** What freeing a stay answers. */
export type FreeStayResult =
    | Extract<ApiResult<UnitOccupancyChange>, { readonly ok: true }>
    | (Extract<ApiResult<UnitOccupancyChange>, { readonly ok: false }> & {
          /** The first parts of a long stay were freed, up to this day, which is still taken. */
          readonly freedUntil?: string;
      });

/** `POST /units/occupancy/batch`: applies to every unit or to none. */
function sendBatch({
    accommodationId,
    body
}: {
    readonly accommodationId: string;
    readonly body: UnitOccupancyBatchHttpBody;
}): Promise<ApiResult<UnitOccupancyChange>> {
    return apiClient.postProtected({
        path: `/api/v1/protected/accommodations/${encodeURIComponent(accommodationId)}/units/occupancy/batch`,
        body,
        timeoutMs: BATCH_TIMEOUT_MS
    });
}

/** Changes the nights the owner enters by hand. */
export const unitOccupancyApi = {
    /**
     * Marks a stay in several units, in a single request.
     *
     * @param input.accommodationId - The complex or hotel
     * @param input.unitIds - The units
     * @param input.from - The day they arrive, `YYYY-MM-DD`
     * @param input.to - The day they leave. It stays free
     * @param input.note - Private note of the owner
     * @returns 409 `UNIT_DATES_TAKEN` with `details.units` when any of those nights is taken
     */
    block({
        accommodationId,
        unitIds,
        from,
        to,
        note
    }: {
        readonly accommodationId: string;
        readonly unitIds: readonly string[];
        readonly from: string;
        readonly to: string;
        readonly note: string | null;
    }): Promise<ApiResult<UnitOccupancyChange>> {
        return sendBatch({
            accommodationId,
            body: { unitIds: [...unitIds], from, to, action: 'block', note }
        });
    },

    /**
     * Frees the nights of one stay that the owner entered. What another calendar holds stays taken.
     * It is one request, unless the stay is longer than the {@link MAX_OCCUPANCY_BATCH_NIGHTS} the
     * API takes at a time: then it goes in parts and stops at the first one that fails.
     *
     * @param input.accommodationId - The complex or hotel
     * @param input.unitId - The unit
     * @param input.from - The day they arrive, `YYYY-MM-DD`
     * @param input.to - The day they leave: that night is not touched
     */
    async free({
        accommodationId,
        unitId,
        from,
        to
    }: {
        readonly accommodationId: string;
        readonly unitId: string;
        readonly from: string;
        readonly to: string;
    }): Promise<FreeStayResult> {
        const nights = listOccupancyNights({ from, to });
        const occupancy: AccommodationOccupancy[] = [];
        for (let index = 0; index < nights.length; index += MAX_OCCUPANCY_BATCH_NIGHTS) {
            const result = await sendBatch({
                accommodationId,
                body: {
                    unitIds: [unitId],
                    from: nights[index] ?? from,
                    to: nights[index + MAX_OCCUPANCY_BATCH_NIGHTS] ?? to,
                    action: 'free'
                }
            });
            if (!result.ok) return index === 0 ? result : { ...result, freedUntil: nights[index] };
            occupancy.push(...result.data.occupancy);
        }
        return { ok: true, data: { occupancy } };
    }
};
