/**
 * Owner iCal export management (HOS-2588).
 *
 * ```
 * GET    /api/v1/protected/accommodations/{id}/calendar-sync/export   status only
 * POST   /api/v1/protected/accommodations/{id}/calendar-sync/export   issue or regenerate (URL shown once)
 * DELETE /api/v1/protected/accommodations/{id}/calendar-sync/export   idempotent revoke
 * ```
 *
 * All three need ownership + `ACCOMMODATION_OCCUPANCY_MANAGE`
 * (a foreign listing answers 404). Only issuing
 * and regenerating also need the live `CAN_SYNC_EXTERNAL_CALENDAR`
 * entitlement, declared through `listingAccess` with the `externalSync` trait
 * exactly as `connect-ical` does, so a downgraded owner can still see the
 * status and revoke. Responses are `private, no-store`: the POST body carries
 * the secret URL.
 *
 * The public feed itself lives in `routes/calendar-export/public/feed.ts`.
 *
 * @module routes/accommodation/protected/calendarExport
 */

import {
    AccommodationIdSchema,
    type CalendarExportIssueResponse,
    CalendarExportIssueResponseSchema,
    type CalendarExportRevokeResponse,
    CalendarExportRevokeResponseSchema,
    type CalendarExportStatusResponse,
    CalendarExportStatusResponseSchema,
    PermissionEnum,
    PublicationStatusEnum,
    VerticalEnum
} from '@repo/schemas';
import { assertOccupancyReadAccess, entityNotFoundError } from '@repo/service-core';
import type { Context } from 'hono';
import {
    getCalendarExportState,
    issueCalendarExport,
    revokeCalendarExport
} from '../../../services/calendar-export/calendar-export.service';
import { getActorFromContext } from '../../../utils/actor';
import { env } from '../../../utils/env';
import { createProtectedRoute } from '../../../utils/route-factory';

/** The secret URL and the state must never be stored by any cache. */
const NO_STORE = 'private, no-store';
const requiredPermissions = [PermissionEnum.ACCOMMODATION_OCCUPANCY_MANAGE];

async function requireExportOwner(ctx: Context, accommodationId: string) {
    const actor = getActorFromContext(ctx);
    const accommodation = await assertOccupancyReadAccess({ actor, accommodationId });
    // The calendar read helper admits inspection staff; export management is owner-only.
    if (accommodation.ownerId !== actor.id) {
        throw entityNotFoundError({ entityName: 'Accommodation' });
    }
    return accommodation;
}

/** Builds the complete public feed URL for a raw token. */
function buildFeedUrl({ token }: { readonly token: string }): string {
    return `${env.HOSPEDA_API_URL.replace(/\/$/, '')}/api/v1/public/calendar-exports/${token}.ics`;
}

/** GET status of the export (never the URL). */
export const protectedCalendarExportStatusRoute = createProtectedRoute({
    method: 'get',
    path: '/{id}/calendar-sync/export',
    requiredPermissions,
    summary: 'Get the iCal export status of an accommodation (owner)',
    description:
        'Tells whether a live export feed exists and when it was issued. Never returns the URL: a ' +
        'lost URL is regenerated. Requires ownership and ACCOMMODATION_OCCUPANCY_MANAGE; no ' +
        'entitlement gate so a downgraded owner can still see it.',
    tags: ['Accommodations'],
    requestParams: { id: AccommodationIdSchema },
    responseSchema: CalendarExportStatusResponseSchema,
    handler: async (
        ctx: Context,
        params: Record<string, unknown>
    ): Promise<CalendarExportStatusResponse> => {
        ctx.header('Cache-Control', NO_STORE);
        const accommodationId = params.id as string;
        const accommodation = await requireExportOwner(ctx, accommodationId);
        return getCalendarExportState({ accommodationId, ownerId: accommodation.ownerId });
    }
});

/** POST issue or regenerate the export URL. */
export const protectedCalendarExportIssueRoute = createProtectedRoute({
    method: 'post',
    actAs: 'DENY',
    path: '/{id}/calendar-sync/export',
    requiredPermissions,
    listingAccess: {
        vertical: VerticalEnum.ACCOMMODATION,
        operation: 'EDIT',
        // `read` on purpose, as `connect-ical`: the contract is the `externalSync` trait key alone.
        listingSection: { id: 'calendar', intent: 'read' },
        sectionTraits: ['externalSync'],
        idParam: 'id'
    },
    summary: 'Issue or regenerate the iCal export URL (owner)',
    description:
        'Creates the secret iCal feed URL for this accommodation, or regenerates it: the previous ' +
        'URL stops working immediately and exactly one valid URL remains. The full URL is returned ' +
        'once and cannot be read again. Requires ownership, ACCOMMODATION_OCCUPANCY_MANAGE and a ' +
        'live CAN_SYNC_EXTERNAL_CALENDAR entitlement. Archived or purged listings answer 404.',
    tags: ['Accommodations'],
    requestParams: { id: AccommodationIdSchema },
    responseSchema: CalendarExportIssueResponseSchema,
    handler: async (
        ctx: Context,
        params: Record<string, unknown>
    ): Promise<CalendarExportIssueResponse> => {
        ctx.header('Cache-Control', NO_STORE);
        const accommodationId = params.id as string;
        const accommodation = await requireExportOwner(ctx, accommodationId);
        if (
            accommodation.publicationStatus === PublicationStatusEnum.ARCHIVED ||
            accommodation.publicationStatus === PublicationStatusEnum.PURGED
        ) {
            throw entityNotFoundError({ entityName: 'Accommodation' });
        }
        const issued = await issueCalendarExport({
            accommodationId,
            ownerId: accommodation.ownerId
        });
        return {
            url: buildFeedUrl({ token: issued.token }),
            issuedAt: issued.issuedAt,
            rotatedAt: issued.rotatedAt
        };
    }
});

/** DELETE revoke the export URL. */
export const protectedCalendarExportRevokeRoute = createProtectedRoute({
    method: 'delete',
    actAs: 'DENY',
    path: '/{id}/calendar-sync/export',
    requiredPermissions,
    summary: 'Revoke the iCal export URL (owner)',
    description:
        'Revokes the live export feed. Idempotent: revoking when there is none answers ' +
        '{ revoked: false }. Requires ownership and ACCOMMODATION_OCCUPANCY_MANAGE; no entitlement ' +
        'gate so a downgraded owner can still revoke.',
    tags: ['Accommodations'],
    requestParams: { id: AccommodationIdSchema },
    responseSchema: CalendarExportRevokeResponseSchema,
    handler: async (
        ctx: Context,
        params: Record<string, unknown>
    ): Promise<CalendarExportRevokeResponse> => {
        ctx.header('Cache-Control', NO_STORE);
        const accommodationId = params.id as string;
        await requireExportOwner(ctx, accommodationId);
        return revokeCalendarExport({ accommodationId });
    }
});
