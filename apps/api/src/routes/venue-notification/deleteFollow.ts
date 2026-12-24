/**
 * Unfollow a venue (HOS-2266).
 *
 * Contract order: 401 (no session), 403 `EMAIL_NOT_VERIFIED`, 400 (uuid shape),
 * 404 (missing, unpublished or foreign), then 422/403 business rules. These
 * routes declare no `emailUnverifiedOperation`, so the account must be verified
 * (without a verified email there is nowhere to send the notice).
 *
 * @module routes/venue-notification/deleteFollow
 */
import { VenueFollowParamsSchema, VenueFollowResultSchema } from '@repo/schemas';
import type { Context } from 'hono';
import { getActorFromContext } from '../../utils/actor';
import { createProtectedRoute } from '../../utils/route-factory';
import {
    unwrapVenueNotificationResult,
    venueNotificationService
} from '../../utils/venue-notifications/notification-service';
import { VENUE_NOTIFICATION_RATE_LIMIT } from './rate-limit';

/** DELETE /{id}/follow: stop following a venue. Idempotent, never plan-gated. */
export const protectedDeleteVenueFollowRoute = createProtectedRoute({
    method: 'delete',
    actAs: 'DENY',
    path: '/{id}/follow',
    summary: 'Unfollow a venue',
    description:
        'Idempotent and never plan-gated: a tourist can always leave, even when the venue lowered its plan. 404 only when the venue does not exist.',
    tags: ['Venue Notifications'],
    protectedTag: false,
    requestParams: VenueFollowParamsSchema.shape,
    responseSchema: VenueFollowResultSchema,
    successStatusCode: 200,
    options: { customRateLimit: VENUE_NOTIFICATION_RATE_LIMIT },
    handler: async (ctx: Context, params: Record<string, unknown>) =>
        unwrapVenueNotificationResult(
            await venueNotificationService.unfollowVenue({
                actor: getActorFromContext(ctx),
                venueId: params.id as string
            }),
            ctx
        )
});
