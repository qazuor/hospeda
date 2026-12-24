/**
 * Tourist routes of the venue guest list (HOS-2274).
 *
 * - `POST /api/v1/protected/guest-list-entries`: sign up (201), 10 per hour per user.
 * - `GET /api/v1/protected/me/guest-list-entries`: the caller's entries.
 * - `POST /api/v1/protected/me/guest-list-entries/{id}/cancel`: cancel one,
 *   up to 2 h before the start; somebody else's entry is a 404.
 *
 * The protected tier answers 401 without a session and 403 `EMAIL_NOT_VERIFIED`
 * for an unverified account, before anything else (these routes declare no
 * `emailUnverifiedOperation`, so the account must be verified).
 *
 * @module routes/venue-guest-list/tourist
 */
import {
    VENUE_GUEST_LIST_REGISTER_RATE_LIMIT_PER_HOUR,
    VenueGuestEntryStatusSchema,
    VenueGuestListMyEntryParamsSchema,
    VenueGuestListMyEntrySchema,
    VenueGuestListRegisterInputSchema
} from '@repo/schemas';
import type { Context } from 'hono';
import { z } from 'zod';
import { createSlidingWindowPerUserRateLimit } from '../../middlewares/rate-limit';
import { getActorFromContext } from '../../utils/actor';
import { createProtectedRoute } from '../../utils/route-factory';
import {
    unwrapGuestListResult,
    venueGuestListService
} from '../../utils/venue-guest-list/guest-list-service';

const ONE_HOUR_MS = 3_600_000;

/** POST /guest-list-entries: sign up to one date of an event's list. */
export const protectedRegisterGuestListEntryRoute = createProtectedRoute({
    method: 'post',
    actAs: 'DENY',
    path: '/',
    summary: 'Sign up to the guest list of a venue event',
    description:
        'Confirmed on the spot when the list is open and has room (capacity counts people, per date). 409 LIST_FULL, LIST_CLOSED or ALREADY_REGISTERED otherwise. The name comes from the profile; the venue never sees the email. Requires a verified email.',
    tags: ['Venue Guest List'],
    protectedTag: false,
    requestBody: VenueGuestListRegisterInputSchema,
    responseSchema: VenueGuestListMyEntrySchema,
    options: {
        middlewares: [
            createSlidingWindowPerUserRateLimit({
                windowMs: ONE_HOUR_MS,
                max: VENUE_GUEST_LIST_REGISTER_RATE_LIMIT_PER_HOUR,
                keyPrefix: 'vgl:register'
            })
        ]
    },
    handler: async (
        _ctx: Context,
        _params: Record<string, unknown>,
        body: Record<string, unknown>
    ) =>
        unwrapGuestListResult(
            await venueGuestListService.register({
                actor: getActorFromContext(_ctx),
                input: body as never
            })
        )
});

/** GET /me/guest-list-entries: the caller's own entries. */
export const protectedListMyGuestListEntriesRoute = createProtectedRoute({
    method: 'get',
    path: '/',
    summary: 'List my guest list entries',
    description: 'The caller’s own entries, newest date first, with the event and venue data.',
    tags: ['Venue Guest List'],
    protectedTag: false,
    responseSchema: z.object({ items: z.array(VenueGuestListMyEntrySchema) }),
    handler: async (ctx: Context) =>
        unwrapGuestListResult(
            await venueGuestListService.listMine({ actor: getActorFromContext(ctx) })
        )
});

/** POST /me/guest-list-entries/{id}/cancel: cancel one of my entries. */
export const protectedCancelMyGuestListEntryRoute = createProtectedRoute({
    method: 'post',
    actAs: 'DENY',
    path: '/{id}/cancel',
    summary: 'Cancel my guest list entry',
    description:
        'Allowed up to 2 hours before the occurrence start (409 CANCEL_WINDOW_CLOSED after). The venue owner is emailed. An entry that is not the caller’s is a 404.',
    tags: ['Venue Guest List'],
    protectedTag: false,
    requestParams: VenueGuestListMyEntryParamsSchema.shape,
    responseSchema: z.object({ id: z.string().uuid(), status: VenueGuestEntryStatusSchema }),
    successStatusCode: 200,
    handler: async (ctx: Context, params: Record<string, unknown>) =>
        unwrapGuestListResult(
            await venueGuestListService.cancelByGuest({
                actor: getActorFromContext(ctx),
                entryId: params.id as string
            })
        )
});
