/**
 * Venue notification subscriptions service barrel (HOS-2266).
 *
 * @module services/venue-notification
 */

export {
    listEventSubscriberUserIds,
    listFollowerUserIds,
    type VenueNotificationAudiencePage,
    type VenueNotificationAudienceReader,
    venueNotificationAudienceReader
} from './venue-notification.audience';
export type {
    IsNotificationsEnabled,
    IsOwnerNotificationsEntitled
} from './venue-notification.ports';
export {
    VenueNotificationSubscriptionService,
    type VenueNotificationSubscriptionServiceConfig
} from './venue-notification.service';
