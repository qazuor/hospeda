/**
 * Notification state of a venue page (HOS-2266).
 *
 * Contract order: 401 (no session), 403 `EMAIL_NOT_VERIFIED`, 400 (uuid shape),
 * 404 (missing, unpublished or foreign), then 422/403 business rules. These
 * routes declare no `emailUnverifiedOperation`, so the account must be verified
 * (without a verified email there is nowhere to send the notice).
 *
 * @module routes/venue-notification/getState
 */
import { VenueFollowParamsSchema, VenueNotificationStateSchema } from '@repo/schemas';
import type { Context } from 'hono';
import { getActorFromContext } from '../../utils/actor';
import { createProtectedRoute } from '../../utils/route-factory';
import {
    unwrapVenueNotificationResult,
    venueNotificationService
} from '../../utils/venue-notifications/notification-service';
import { VENUE_NOTIFICATION_RATE_LIMIT } from './rate-limit';

/** GET /{id}/notification-state: the caller's follow and "Avisame" state, one call per page. */
export const protectedGetVenueNotificationStateRoute = createProtectedRoute({
    method: 'get',
    path: '/{id}/notification-state',
    summary: 'Get my notification state on a venue',
    description:
        'One call per venue page: whether the caller follows the venue and which events they subscribed to. 404 for a venue that is missing or not published.',
    tags: ['Venue Notifications'],
    protectedTag: false,
    requestParams: VenueFollowParamsSchema.shape,
    responseSchema: VenueNotificationStateSchema,
    options: { customRateLimit: VENUE_NOTIFICATION_RATE_LIMIT },
    handler: async (ctx: Context, params: Record<string, unknown>) =>
        unwrapVenueNotificationResult(
            await venueNotificationService.getNotificationState({
                actor: getActorFromContext(ctx),
                venueId: params.id as string
            }),
            ctx
        )
});
