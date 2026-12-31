/**
 * POST /api/v1/protected/accommodations/:id/calendar-sync/connect-google
 *
 * Owner self-service: start the Google Calendar connect (OAuth) flow for an
 * accommodation (HOS-157 Phase 2 — Layer 4, spec section 6).
 *
 * Gate model (mirrors the manual occupancy write routes): ownership +
 * `ACCOMMODATION_OCCUPANCY_MANAGE` are enforced inline via
 * `assertOccupancyManageAccess`; external calendar connections run without
 * the former billing entitlement during the transition.
 * The listing access resolver requires the route capability on the owner.
 *
 * The handler does NOT redirect the browser itself — it returns the Google
 * authorization URL so the web app (which made an authenticated fetch) can
 * navigate the user there. The one-time CSRF `state` binds the accommodation +
 * user server-side (see `calendar-oauth-state.ts`); `access_type=offline` +
 * `prompt=consent` guarantee Google issues a refresh token.
 *
 * @module routes/accommodation/protected/calendarConnectGoogle
 */

import { AccommodationIdSchema, VerticalEnum } from '@repo/schemas';
import { assertOccupancyManageAccess } from '@repo/service-core';
import type { Context } from 'hono';
import { getActorFromContext } from '../../../utils/actor';
import { createProtectedRoute } from '../../../utils/route-factory';
import {
    ConnectGoogleBodySchema,
    ConnectGoogleResponseSchema,
    SafeReturnToSchema,
    startGoogleConnect
} from './calendarGoogle.shared';

export { SafeReturnToSchema };

/**
 * POST /api/v1/protected/accommodations/:id/calendar-sync/connect-google
 *
 * Returns the Google OAuth authorization URL the web app should send the host
 * to. Requires ownership + `ACCOMMODATION_OCCUPANCY_MANAGE` and a live
 * `CAN_SYNC_EXTERNAL_CALENDAR` entitlement.
 */
export const protectedCalendarConnectGoogleRoute = createProtectedRoute({
    method: 'post',
    actAs: 'DENY',
    path: '/{id}/calendar-sync/connect-google',
    listingAccess: {
        vertical: VerticalEnum.ACCOMMODATION,
        operation: 'EDIT',
        // `read` on purpose (HOS-1809): the route's contract is the `externalSync`
        // trait key ALONE, exactly what the literal capability asked before. A
        // `write` intent would also demand the section key and change the
        // entitlement answered to an owner who lacks both.
        listingSection: { id: 'calendar', intent: 'read' },
        sectionTraits: ['externalSync'],
        idParam: 'id'
    },
    summary: 'Start the Google Calendar connect flow (owner)',
    description:
        'Returns the Google OAuth authorization URL for connecting an accommodation to a ' +
        'Google Calendar for occupancy sync. Requires ACCOMMODATION_OCCUPANCY_MANAGE, ' +
        'ownership, and a live CAN_SYNC_EXTERNAL_CALENDAR entitlement.',
    tags: ['Accommodations'],
    requestParams: {
        id: AccommodationIdSchema
    },
    requestBody: ConnectGoogleBodySchema,
    responseSchema: ConnectGoogleResponseSchema,
    handler: async (
        ctx: Context,
        params: Record<string, unknown>,
        body: Record<string, unknown>
    ) => {
        const actor = getActorFromContext(ctx);
        const accommodationId = params.id as string;
        const returnTo = (body as { returnTo?: string }).returnTo;

        // Ownership + MANAGE (throws ServiceError NOT_FOUND / FORBIDDEN). A multi-unit listing
        // answers UNIT_REQUIRED: each unit connects its own account (HOS-4098).
        await assertOccupancyManageAccess({ actor, accommodationId, withoutUnit: true });

        return startGoogleConnect({
            ctx,
            request: {
                accommodationId,
                userId: actor.id,
                ...(returnTo === undefined ? {} : { returnTo })
            }
        });
    }
});
