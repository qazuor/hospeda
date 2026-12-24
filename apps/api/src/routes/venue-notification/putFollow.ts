/**
 * Follow a venue (HOS-2266).
 *
 * Contract order: 401 (no session), 403 `EMAIL_NOT_VERIFIED`, 400 (uuid shape),
 * 404 (missing, unpublished or foreign), then 422/403 business rules. These
 * routes declare no `emailUnverifiedOperation`, so the account must be verified
 * (without a verified email there is nowhere to send the notice).
 *
 * @module routes/venue-notification/putFollow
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

/** PUT /{id}/follow: follow a venue. Idempotent. */
export const protectedPutVenueFollowRoute = createProtectedRoute({
    method: 'put',
    actAs: 'DENY',
    path: '/{id}/follow',
    summary: 'Follow a venue',
    description:
        'Idempotent: follows the venue or reactivates a closed follow. 404 for a venue that is missing or not published, 422 NOTIFICATIONS_NOT_AVAILABLE when the venue plan has no notifications (also the owner following their own venue), 403 LIMIT_REACHED past the per-user technical cap.',
    tags: ['Venue Notifications'],
    protectedTag: false,
    requestParams: VenueFollowParamsSchema.shape,
    responseSchema: VenueFollowResultSchema,
    successStatusCode: 200,
    options: { customRateLimit: VENUE_NOTIFICATION_RATE_LIMIT },
    handler: async (ctx: Context, params: Record<string, unknown>) =>
        unwrapVenueNotificationResult(
            await venueNotificationService.followVenue({
                actor: getActorFromContext(ctx),
                venueId: params.id as string
            }),
            ctx
        )
});
