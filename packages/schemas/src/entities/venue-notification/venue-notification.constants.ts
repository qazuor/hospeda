/**
 * Constants of the venue notification subscriptions (HOS-2266).
 *
 * @module entities/venue-notification/venue-notification.constants
 */

/**
 * Most venues one user may follow at the same time.
 *
 * A TECHNICAL anti-abuse cap, not a plan limit: it is not a catalog limit key
 * and is never sold or shown as a plan feature (HOS-2266 OQ-3).
 */
export const VENUE_FOLLOWS_PER_USER_CAP = 100;

/**
 * Most venue events one user may subscribe to ("Avisame") at the same time.
 *
 * A TECHNICAL anti-abuse cap, not a plan limit (HOS-2266 OQ-3).
 */
export const VENUE_EVENT_SUBSCRIPTIONS_PER_USER_CAP = 200;

/** Catalog entitlement key that turns the notification buttons on for a venue plan. */
export const VENUE_EVENT_NOTIFICATIONS_ENTITLEMENT_KEY = 'venue_event_notifications';

/** Machine reason carried by the 422 when the venue plan has no notifications. */
export const VENUE_NOTIFICATIONS_NOT_AVAILABLE_REASON = 'NOTIFICATIONS_NOT_AVAILABLE';

/**
 * Machine reason of the 409 when an "Avisame" cannot be fulfilled any more: the
 * reminder send time has passed, or less than 2 h remain to the start (HOS-3207).
 * Also the `error.code` on the wire (the `BUSINESS_REFUSAL_CODE_REASONS` rule of HOS-3195).
 */
export const VENUE_EVENT_REMINDER_TOO_LATE_REASON = 'REMINDER_TOO_LATE';

/** Machine reason carried by the `LIMIT_REACHED` of the follow cap. */
export const VENUE_FOLLOWS_LIMIT_REACHED_REASON = 'VENUE_FOLLOWS_CAP_REACHED';

/** Machine reason carried by the `LIMIT_REACHED` of the event subscription cap. */
export const VENUE_EVENT_SUBSCRIPTIONS_LIMIT_REACHED_REASON =
    'VENUE_EVENT_SUBSCRIPTIONS_CAP_REACHED';

/** Most rows the audience reader returns in one page. */
export const VENUE_NOTIFICATION_AUDIENCE_PAGE_MAX = 500;
