/**
 * @file interaction-capture.ts
 * @description Fire-and-forget beacon for listing interactions (HOS-2256).
 *
 * Sends `POST /api/v1/public/interactions` when a visitor taps a tracked
 * element of a venue, accommodation or experience page (phone, map, website,
 * Instagram, ticket, WhatsApp; the valid pairs depend on the vertical, HOS-2187).
 * It reuses the transport of `view-capture.ts` (`sendBeacon`, then
 * `fetch(keepalive)`, never throws, no-op during SSR), because those are
 * properties of the transport and not of the caller.
 *
 * The caller must NOT `preventDefault` to "make room" for the request: the
 * tapped link navigates in the same tick and `sendBeacon` is precisely the API
 * that survives it.
 */

import type { EntityInteractionKind, TrackableInteractionEntityType } from '@repo/schemas';
import { postBeacon } from '@/lib/analytics/view-capture';

/** Input shape for {@link sendInteractionBeacon}. */
export interface SendInteractionBeaconInput {
    /** Vertical of the listing the visitor is on. Defaults to `VENUE` (HOS-2256 callers). */
    readonly entityType?: `${TrackableInteractionEntityType}`;
    /** UUID of the listing the visitor is on. */
    readonly entityId: string;
    /** What the visitor did. */
    readonly kind: EntityInteractionKind;
    /** UUID of the venue event, for `TICKET_CLICK` and single `EVENT_IMPRESSION` only. */
    readonly eventId?: string | undefined;
    /**
     * Batch of venue event ids for an `EVENT_IMPRESSION` (HOS-2265): the agenda
     * section sends ONE beacon per page, not one per event. Mutually exclusive
     * with `eventId`.
     */
    readonly eventIds?: readonly string[] | undefined;
}

/**
 * Send one interaction to `POST /api/v1/public/interactions`. Never throws.
 *
 * @param input - Listing vertical and id, interaction kind and, for event kinds, the event id(s).
 */
export function sendInteractionBeacon({
    entityType = 'VENUE',
    entityId,
    kind,
    eventId,
    eventIds
}: SendInteractionBeaconInput): void {
    postBeacon({
        path: '/api/v1/public/interactions',
        payload: JSON.stringify({
            entityType,
            entityId,
            kind,
            ...(eventId ? { eventId } : {}),
            ...(eventIds && eventIds.length > 0 ? { eventIds } : {})
        }),
        label: 'interaction-capture',
        withCredentials: true
    });
}
