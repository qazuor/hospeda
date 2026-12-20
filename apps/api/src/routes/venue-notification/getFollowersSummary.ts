/**
 * Follower counts for the venue owner (HOS-2266).
 *
 * Contract order: 401 (no session), 403 `EMAIL_NOT_VERIFIED`, 400 (uuid shape),
 * 404 (missing, unpublished or foreign), then 422/403 business rules. These
 * routes declare no `emailUnverifiedOperation`, so the account must be verified
 * (without a verified email there is nowhere to send the notice).
 *
 * @module routes/venue-notification/getFollowersSummary
 */
import { VenueFollowerSummarySchema, VenueFollowParamsSchema } from '@repo/schemas';
import type { Context } from 'hono';
import { getActorFromContext } from '../../utils/actor';
import { createProtectedRoute } from '../../utils/route-factory';
import {
    unwrapVenueNotificationResult,
    venueNotificationService
} from '../../utils/venue-notifications/notification-service';
import { VENUE_NOTIFICATION_RATE_LIMIT } from './rate-limit';

/** GET /{id}/followers/summary: exact counts for the owner, nothing else. */
export const protectedGetVenueFollowersSummaryRoute = createProtectedRoute({
    method: 'get',
    path: '/{id}/followers/summary',
    summary: 'Get the follower counts of my venue',
    description:
        'Owner only. Two numbers (followers, eventSubscribers) and nothing else: never an id nor an email. 404 for a venue that is not owned by the caller (never 403), 403 ENTITLEMENT_REQUIRED when the owner plan lacks venue_event_notifications.',
    tags: ['Venue Notifications'],
    protectedTag: false,
    requestParams: VenueFollowParamsSchema.shape,
    responseSchema: VenueFollowerSummarySchema,
    options: { customRateLimit: VENUE_NOTIFICATION_RATE_LIMIT },
    handler: async (ctx: Context, params: Record<string, unknown>) =>
        unwrapVenueNotificationResult(
            await venueNotificationService.getOwnerFollowerSummary({
                actor: getActorFromContext(ctx),
                venueId: params.id as string
            }),
            ctx
        )
});
