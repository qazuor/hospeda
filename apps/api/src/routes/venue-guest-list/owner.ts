/**
 * Owner routes of the venue guest list (HOS-2274), mounted under
 * `/api/v1/protected/venues`.
 *
 * Error order (error contract): 401, 403, 400 (shape), 404 (venue, event or
 * entry that is not the caller's), then the listing-access decision and the
 * business rules. A foreign venue, event or entry is a 404, never a 403.
 *
 * @module routes/venue-guest-list/owner
 */
import {
    VenueGuestEntryStatusSchema,
    VenueGuestListConfigInputSchema,
    VenueGuestListConfigSchema,
    VenueGuestListDateQuerySchema,
    VenueGuestListEntryParamsSchema,
    VenueGuestListEventParamsSchema,
    VenueGuestListMarkInputSchema,
    VenueGuestListViewSchema,
    VerticalEnum
} from '@repo/schemas';
import type { Context } from 'hono';
import { z } from 'zod';
import { getActorFromContext } from '../../utils/actor';
import { createProtectedRoute } from '../../utils/route-factory';
import {
    unwrapGuestListResult,
    venueGuestListService
} from '../../utils/venue-guest-list/guest-list-service';
import {
    GUEST_LIST_CAPABILITIES,
    GUEST_LIST_SECTION_ID,
    guestListCapacityLimit
} from './guest-list-access';

const eventParams = VenueGuestListEventParamsSchema.shape;
const dateQuery = VenueGuestListDateQuerySchema.shape;

/** PUT /{id}/events/{eventId}/guest-list: create or update the list of an event. */
export const protectedPutVenueGuestListRoute = createProtectedRoute({
    method: 'put',
    actAs: 'ALLOW',
    path: '/{id}/events/{eventId}/guest-list',
    summary: 'Configure the guest list of a venue event',
    description:
        'Creates or updates the guest list of one event: capacity in people per date, closing offset and companions per guest. Owner-only, nightlife venues only. Requires the venue_guest_list entitlement and a capacity within max_venue_guest_list_size.',
    listingAccess: {
        vertical: VerticalEnum.VENUE,
        operation: 'EDIT',
        idParam: 'id',
        listingSection: { id: GUEST_LIST_SECTION_ID, intent: 'write' },
        capabilities: GUEST_LIST_CAPABILITIES,
        limit: guestListCapacityLimit
    },
    tags: ['Venue', 'Venue Guest List'],
    protectedTag: false,
    requestParams: eventParams,
    requestBody: VenueGuestListConfigInputSchema,
    responseSchema: VenueGuestListConfigSchema,
    successStatusCode: 200,
    handler: async (ctx: Context, params: Record<string, unknown>, body: Record<string, unknown>) =>
        unwrapGuestListResult(
            await venueGuestListService.configure({
                actor: getActorFromContext(ctx),
                venueId: params.id as string,
                eventId: params.eventId as string,
                config: body as never
            })
        )
});

/** DELETE /{id}/events/{eventId}/guest-list: close the list and cancel the active entries. */
export const protectedCloseVenueGuestListRoute = createProtectedRoute({
    method: 'delete',
    actAs: 'ALLOW',
    path: '/{id}/events/{eventId}/guest-list',
    summary: 'Close the guest list of a venue event',
    description:
        'Closes the list and cancels every active entry of the dates still to come; their guests are emailed. Not plan-gated.',
    // `delete` intent: the resolver skips the section key, so closing and marking are never plan-gated.
    listingAccess: {
        vertical: VerticalEnum.VENUE,
        operation: 'EDIT',
        idParam: 'id',
        listingSection: { id: GUEST_LIST_SECTION_ID, intent: 'delete' }
    },
    tags: ['Venue', 'Venue Guest List'],
    protectedTag: false,
    requestParams: eventParams,
    responseSchema: z.object({ cancelled: z.number().int().min(0) }),
    successStatusCode: 200,
    handler: async (ctx: Context, params: Record<string, unknown>) =>
        unwrapGuestListResult(
            await venueGuestListService.closeList({
                actor: getActorFromContext(ctx),
                venueId: params.id as string,
                eventId: params.eventId as string
            })
        )
});

/** GET /{id}/events/{eventId}/guest-list?date=: the table of one date. */
export const protectedGetVenueGuestListRoute = createProtectedRoute({
    method: 'get',
    emailUnverifiedOperation: 'READ_OWN',
    path: '/{id}/events/{eventId}/guest-list',
    summary: 'Read one date of the guest list of a venue event',
    description:
        'Returns the list configuration, the rows (display name, party size, status; never an email) and the internal no-show counter of the venue. Owner-only. Not plan-gated: a downgraded owner keeps reading.',
    listingAccess: {
        vertical: VerticalEnum.VENUE,
        operation: 'READ_OWN',
        idParam: 'id',
        listingSection: { id: GUEST_LIST_SECTION_ID, intent: 'read' }
    },
    tags: ['Venue', 'Venue Guest List'],
    protectedTag: false,
    requestParams: eventParams,
    requestQuery: dateQuery,
    responseSchema: VenueGuestListViewSchema,
    handler: async (
        ctx: Context,
        params: Record<string, unknown>,
        _body: Record<string, unknown>,
        query?: Record<string, unknown>
    ) =>
        unwrapGuestListResult(
            await venueGuestListService.listForDate({
                actor: getActorFromContext(ctx),
                venueId: params.id as string,
                eventId: params.eventId as string,
                date: String(query?.date ?? '')
            })
        )
});

/** GET /{id}/events/{eventId}/guest-list.csv?date=: CSV export of one date. */
export const protectedExportVenueGuestListRoute = createProtectedRoute({
    method: 'get',
    emailUnverifiedOperation: 'READ_OWN',
    path: '/{id}/events/{eventId}/guest-list.csv',
    summary: 'Export one date of the guest list as CSV',
    description:
        'UTF-8 CSV with a BOM and fixed headers (name, party_size, status, registered_at). Formula-leading characters are neutralised; there is no email or phone column. Owner-only.',
    listingAccess: {
        vertical: VerticalEnum.VENUE,
        operation: 'READ_OWN',
        idParam: 'id',
        listingSection: { id: GUEST_LIST_SECTION_ID, intent: 'read' }
    },
    tags: ['Venue', 'Venue Guest List'],
    protectedTag: false,
    requestParams: eventParams,
    requestQuery: dateQuery,
    // The handler answers a raw CSV `Response`; the schema is never used to strip it.
    responseSchema: z.null(),
    handler: async (
        ctx: Context,
        params: Record<string, unknown>,
        _body: Record<string, unknown>,
        query?: Record<string, unknown>
    ) => {
        const { csv, filename } = unwrapGuestListResult(
            await venueGuestListService.exportCsv({
                actor: getActorFromContext(ctx),
                venueId: params.id as string,
                eventId: params.eventId as string,
                date: String(query?.date ?? '')
            })
        );
        return new Response(csv, {
            status: 200,
            headers: {
                'Content-Type': 'text/csv; charset=utf-8',
                'Content-Disposition': `attachment; filename="${filename}"`,
                'Cache-Control': 'private, no-store'
            }
        });
    }
});

/** PATCH /{id}/guest-list-entries/{entryId}: check in, no show or cancel one entry. */
export const protectedMarkVenueGuestListEntryRoute = createProtectedRoute({
    method: 'patch',
    actAs: 'CONFIRM',
    path: '/{id}/guest-list-entries/{entryId}',
    summary: 'Mark an entry of a venue guest list',
    description:
        'check_in, no_show (by hand only, no automatic consequence) or cancel (the guest is emailed). Owner-only. Not plan-gated.',
    // `delete` intent: the resolver skips the section key, so closing and marking are never plan-gated.
    listingAccess: {
        vertical: VerticalEnum.VENUE,
        operation: 'EDIT',
        idParam: 'id',
        listingSection: { id: GUEST_LIST_SECTION_ID, intent: 'delete' }
    },
    tags: ['Venue', 'Venue Guest List'],
    protectedTag: false,
    requestParams: VenueGuestListEntryParamsSchema.shape,
    requestBody: VenueGuestListMarkInputSchema,
    responseSchema: z.object({ id: z.string().uuid(), status: VenueGuestEntryStatusSchema }),
    successStatusCode: 200,
    handler: async (ctx: Context, params: Record<string, unknown>, body: Record<string, unknown>) =>
        unwrapGuestListResult(
            await venueGuestListService.markByVenue({
                actor: getActorFromContext(ctx),
                venueId: params.id as string,
                entryId: params.entryId as string,
                action: (body as { action: never }).action
            })
        )
});
