/**
 * Cancel "Avisame" on a venue event (HOS-2266).
 *
 * Contract order: 401 (no session), 403 `EMAIL_NOT_VERIFIED`, 400 (uuid shape),
 * 404 (missing, unpublished or foreign), then 422/403 business rules. These
 * routes declare no `emailUnverifiedOperation`, so the account must be verified
 * (without a verified email there is nowhere to send the notice).
 *
 * @module routes/venue-notification/deleteSubscription
 */
import {
    VenueEventSubscriptionParamsSchema,
    VenueEventSubscriptionResultSchema
} from '@repo/schemas';
import type { Context } from 'hono';
import { getActorFromContext } from '../../utils/actor';
import { createProtectedRoute } from '../../utils/route-factory';
import {
    unwrapVenueNotificationResult,
    venueNotificationService
} from '../../utils/venue-notifications/notification-service';
import { VENUE_NOTIFICATION_RATE_LIMIT } from './rate-limit';

/** DELETE /{id}/events/{eventId}/subscription: cancel "Avisame". Idempotent, never plan-gated. */
export const protectedDeleteVenueEventSubscriptionRoute = createProtectedRoute({
    method: 'delete',
    actAs: 'DENY',
    path: '/{id}/events/{eventId}/subscription',
    summary: 'Cancel a venue event subscription',
    description:
        'Idempotent and never plan-gated. 404 only when the venue or the event does not exist.',
    tags: ['Venue Notifications'],
    protectedTag: false,
    requestParams: VenueEventSubscriptionParamsSchema.shape,
    responseSchema: VenueEventSubscriptionResultSchema,
    successStatusCode: 200,
    options: { customRateLimit: VENUE_NOTIFICATION_RATE_LIMIT },
    handler: async (ctx: Context, params: Record<string, unknown>) =>
        unwrapVenueNotificationResult(
            await venueNotificationService.unsubscribeFromEvent({
                actor: getActorFromContext(ctx),
                venueId: params.id as string,
                eventId: params.eventId as string
            }),
            ctx
        )
});
