/**
 * @file pending-count.ts
 * @description How many reservation requests a venue has waiting for an answer,
 * for the listing hub's «Para atender» (server side).
 *
 * @module lib/venue-reservations/pending-count
 */

import { webLogger } from '@/lib/logger';
import { listReservationDay } from './reservations-api';

/** Today in the market time zone, `YYYY-MM-DD`. */
function marketToday(): string {
    return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Argentina/Buenos_Aires'
    }).format(new Date());
}

/**
 * Sums the pending requests from today on, as the reservations panel counts
 * them. A failed read answers `0`: the hub then says nothing about
 * reservations, and the reservations tool stays one tap away.
 *
 * @param params.venueId - The venue id.
 * @param params.cookieHeader - The owner's session cookie (SSR).
 * @returns The number of pending requests.
 */
export async function readPendingReservationCount({
    venueId,
    cookieHeader
}: {
    readonly venueId: string;
    readonly cookieHeader?: string;
}): Promise<number> {
    try {
        const result = await listReservationDay({ venueId, date: marketToday(), cookieHeader });
        if (!result.ok) return 0;
        return result.data.pendingByDate.reduce((total, day) => total + day.count, 0);
    } catch (error) {
        webLogger.warn('[hub] pending reservations read failed', {
            venueId,
            error: error instanceof Error ? error.message : String(error)
        });
        return 0;
    }
}
