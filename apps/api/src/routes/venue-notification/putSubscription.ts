/**
 * "Avisame" on a venue event (HOS-2266).
 *
 * Contract order: 401 (no session), 403 `EMAIL_NOT_VERIFIED`, 400 (uuid shape),
 * 404 (missing, unpublished or foreign), then 422/403 business rules. These
 * routes declare no `emailUnverifiedOperation`, so the account must be verified
 * (without a verified email there is nowhere to send the notice).
 *
 * @module routes/venue-notification/putSubscription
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

/** PUT /{id}/events/{eventId}/subscription: "Avisame". Idempotent. */
export const protectedPutVenueEventSubscriptionRoute = createProtectedRoute({
    method: 'put',
    actAs: 'DENY',
    path: '/{id}/events/{eventId}/subscription',
    summary: 'Subscribe to a venue event ("Avisame")',
    description:
        'Idempotent. Independent from following the venue. 404 when the event is not an active, upcoming event of that published venue, 422 NOTIFICATIONS_NOT_AVAILABLE when the venue plan has no notifications, 409 REMINDER_TOO_LATE when a one-off event reminder can no longer be sent (send time passed or under 2 hours to the start; a weekly event rolls to the following occurrence, returned as reminderDate), 403 LIMIT_REACHED past the per-user technical cap.',
    tags: ['Venue Notifications'],
    protectedTag: false,
    requestParams: VenueEventSubscriptionParamsSchema.shape,
    responseSchema: VenueEventSubscriptionResultSchema,
    successStatusCode: 200,
    options: { customRateLimit: VENUE_NOTIFICATION_RATE_LIMIT },
    handler: async (ctx: Context, params: Record<string, unknown>) =>
        unwrapVenueNotificationResult(
            await venueNotificationService.subscribeToEvent({
                actor: getActorFromContext(ctx),
                venueId: params.id as string,
                eventId: params.eventId as string
            }),
            ctx
        )
});
