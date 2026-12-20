/**
 * My venue notifications ("Mi cuenta") (HOS-2266).
 *
 * Contract order: 401 (no session), 403 `EMAIL_NOT_VERIFIED`, 400 (uuid shape),
 * 404 (missing, unpublished or foreign), then 422/403 business rules. These
 * routes declare no `emailUnverifiedOperation`, so the account must be verified
 * (without a verified email there is nowhere to send the notice).
 *
 * @module routes/venue-notification/listMine
 */
import { VenueNotificationMineSchema } from '@repo/schemas';
import type { Context } from 'hono';
import { getActorFromContext } from '../../utils/actor';
import { createProtectedRoute } from '../../utils/route-factory';
import {
    unwrapVenueNotificationResult,
    venueNotificationService
} from '../../utils/venue-notifications/notification-service';
import { VENUE_NOTIFICATION_RATE_LIMIT } from './rate-limit';

/** GET /me/venue-notifications: the caller's follows and "Avisame" subscriptions. */
export const protectedListMyVenueNotificationsRoute = createProtectedRoute({
    method: 'get',
    path: '/',
    summary: 'List my venue notifications',
    description:
        'Follows and event subscriptions of the caller with the venue name and the event data. `paused` is true when the venue plan has no notifications today (the rows are kept).',
    tags: ['Venue Notifications'],
    protectedTag: false,
    responseSchema: VenueNotificationMineSchema,
    options: { customRateLimit: VENUE_NOTIFICATION_RATE_LIMIT },
    handler: async (ctx: Context) =>
        unwrapVenueNotificationResult(
            await venueNotificationService.listMine({ actor: getActorFromContext(ctx) }),
            ctx
        )
});
