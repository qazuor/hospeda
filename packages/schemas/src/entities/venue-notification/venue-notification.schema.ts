/**
 * Zod schemas of the venue notification subscriptions (HOS-2266): follow a
 * venue and "Avisame" on one event.
 *
 * Privacy rule baked into the shapes: the owner summary
 * ({@link VenueFollowerSummarySchema}) holds two numbers and nothing else, so
 * it can never carry a user id or an email.
 *
 * @module entities/venue-notification/venue-notification.schema
 */
import { z } from 'zod';
import { VenueEventRecurrenceSchema } from '../venue/subtypes/venue.event.schema.js';
import { VENUE_NOTIFICATION_AUDIENCE_PAGE_MAX } from './venue-notification.constants.js';

const IdSchema = z.string().uuid({ message: 'zodError.common.id.invalidUuid' });

/** Path params of the follow routes. */
export const VenueFollowParamsSchema = z.object({ id: IdSchema });
/** Path params of the follow routes. */
export type VenueFollowParams = z.infer<typeof VenueFollowParamsSchema>;

/** Path params of the event subscription routes. */
export const VenueEventSubscriptionParamsSchema = z.object({ id: IdSchema, eventId: IdSchema });
/** Path params of the event subscription routes. */
export type VenueEventSubscriptionParams = z.infer<typeof VenueEventSubscriptionParamsSchema>;

/** Body-less result of `PUT/DELETE .../follow`. */
export const VenueFollowResultSchema = z.object({ following: z.boolean() });
/** Result of `PUT/DELETE .../follow`. */
export type VenueFollowResult = z.infer<typeof VenueFollowResultSchema>;

/** Result of `PUT/DELETE .../events/:eventId/subscription`. */
export const VenueEventSubscriptionResultSchema = z.object({
    subscribed: z.boolean(),
    /**
     * Occurrence day (`YYYY-MM-DD`) the reminder is for (HOS-3207). For a weekly event too
     * late this week it is the following week. Absent when not subscribed or unknown.
     */
    reminderDate: z.string().nullable().optional()
});
/** Result of `PUT/DELETE .../events/:eventId/subscription`. */
export type VenueEventSubscriptionResult = z.infer<typeof VenueEventSubscriptionResultSchema>;

/** Result of `GET .../notification-state`: ONE call per venue page. */
export const VenueNotificationStateSchema = z.object({
    following: z.boolean(),
    subscribedEventIds: z.array(IdSchema),
    /**
     * Events the caller subscribed to whose reminder will never be sent (HOS-3207): the
     * job would discard it. They are NOT in `subscribedEventIds`. Defaults to `[]` so an
     * older payload still parses.
     */
    unsendableEventIds: z.array(IdSchema).default([]),
    /**
     * Occurrence day (`YYYY-MM-DD`) of each subscribed event's reminder, keyed by event id
     * (HOS-3207). Defaults to `{}` so an older payload still parses.
     */
    reminderDates: z.record(IdSchema, z.string()).default({})
});
/** Result of `GET .../notification-state`. */
export type VenueNotificationState = z.infer<typeof VenueNotificationStateSchema>;

/** One followed venue in "Mi cuenta". */
export const VenueFollowItemSchema = z.object({
    id: IdSchema,
    venueId: IdSchema,
    venueName: z.string(),
    venueSlug: z.string(),
    /** `true` when the venue plan has no notifications today: no mail goes out. */
    paused: z.boolean(),
    createdAt: z.coerce.date()
});
/** One followed venue in "Mi cuenta". */
export type VenueFollowItem = z.infer<typeof VenueFollowItemSchema>;

/** One "Avisame" subscription in "Mi cuenta". */
export const VenueEventSubscriptionItemSchema = z.object({
    id: IdSchema,
    venueId: IdSchema,
    venueName: z.string(),
    venueSlug: z.string(),
    eventId: IdSchema,
    eventTitle: z.string(),
    /** Schedule hint: `date` for a one-off event, `weekday` (0-6) for a weekly one. */
    recurrence: VenueEventRecurrenceSchema,
    date: z.string().nullable(),
    weekday: z.number().int().min(0).max(6).nullable(),
    startTime: z.string(),
    /** `true` when the venue plan has no notifications today: no mail goes out. */
    paused: z.boolean(),
    createdAt: z.coerce.date()
});
/** One "Avisame" subscription in "Mi cuenta". */
export type VenueEventSubscriptionItem = z.infer<typeof VenueEventSubscriptionItemSchema>;

/** Result of `GET /me/venue-notifications`. */
export const VenueNotificationMineSchema = z.object({
    follows: z.array(VenueFollowItemSchema),
    eventSubscriptions: z.array(VenueEventSubscriptionItemSchema)
});
/** Result of `GET /me/venue-notifications`. */
export type VenueNotificationMine = z.infer<typeof VenueNotificationMineSchema>;

/** Owner summary: the EXACT counts, no ids, no emails (HOS-2266 OQ-4). */
export const VenueFollowerSummarySchema = z
    .object({
        followers: z.number().int().min(0),
        eventSubscribers: z.number().int().min(0)
    })
    .strict();
/** Owner summary of followers. */
export type VenueFollowerSummary = z.infer<typeof VenueFollowerSummarySchema>;

/** Machine reasons of a refused follow/subscribe. */
export const VenueNotificationErrorReasonSchema = z.enum([
    'NOTIFICATIONS_NOT_AVAILABLE',
    'REMINDER_TOO_LATE',
    'VENUE_FOLLOWS_CAP_REACHED',
    'VENUE_EVENT_SUBSCRIPTIONS_CAP_REACHED'
]);
/** Machine reason of a refused follow/subscribe. */
export type VenueNotificationErrorReason = z.infer<typeof VenueNotificationErrorReasonSchema>;

/** Keyset page request of the audience reader (HOS-2267/2268/2269). */
export const VenueNotificationAudiencePageSchema = z.object({
    afterId: IdSchema.optional(),
    limit: z.number().int().min(1).max(VENUE_NOTIFICATION_AUDIENCE_PAGE_MAX)
});
/** Keyset page request of the audience reader. */
export type VenueNotificationAudiencePage = z.infer<typeof VenueNotificationAudiencePageSchema>;

/** Row of a `venue_follow` as the models see it. */
export const VenueFollowRowSchema = z.object({
    id: IdSchema,
    userId: IdSchema,
    venueId: IdSchema,
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
    deletedAt: z.coerce.date().nullable()
});
/** Row of a `venue_follow`. */
export type VenueFollowRow = z.infer<typeof VenueFollowRowSchema>;

/** Row of a `venue_event_subscription` as the models see it. */
export const VenueEventSubscriptionRowSchema = z.object({
    id: IdSchema,
    userId: IdSchema,
    venueId: IdSchema,
    venueEventId: IdSchema,
    remindForDate: z.string().nullable(),
    remindedAt: z.coerce.date().nullable(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
    deletedAt: z.coerce.date().nullable()
});
/** Row of a `venue_event_subscription`. */
export type VenueEventSubscriptionRow = z.infer<typeof VenueEventSubscriptionRowSchema>;
