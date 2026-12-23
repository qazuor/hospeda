import { describe, expect, it } from 'vitest';
import {
    VENUE_EVENT_SUBSCRIPTIONS_PER_USER_CAP,
    VENUE_FOLLOWS_PER_USER_CAP,
    VENUE_NOTIFICATION_AUDIENCE_PAGE_MAX,
    VENUE_NOTIFICATIONS_NOT_AVAILABLE_REASON,
    VenueEventSubscriptionParamsSchema,
    VenueFollowerSummarySchema,
    VenueFollowParamsSchema,
    VenueNotificationAudiencePageSchema,
    VenueNotificationErrorReasonSchema,
    VenueNotificationMineSchema,
    VenueNotificationStateSchema
} from '../../../src/index.js';

const UUID = '3f8b6f1e-2c1d-4b0a-9a55-0e6d6f0a1b2c';

describe('venue notification constants', () => {
    it('keeps the technical caps from the owner decision', () => {
        expect(VENUE_FOLLOWS_PER_USER_CAP).toBe(100);
        expect(VENUE_EVENT_SUBSCRIPTIONS_PER_USER_CAP).toBe(200);
    });

    it('exposes the not-available reason as an accepted error reason', () => {
        expect(
            VenueNotificationErrorReasonSchema.safeParse(VENUE_NOTIFICATIONS_NOT_AVAILABLE_REASON)
                .success
        ).toBe(true);
        expect(VenueNotificationErrorReasonSchema.safeParse('OTHER').success).toBe(false);
    });
});

describe('route params', () => {
    it('accepts uuids and rejects anything else', () => {
        expect(VenueFollowParamsSchema.safeParse({ id: UUID }).success).toBe(true);
        expect(VenueFollowParamsSchema.safeParse({ id: 'nope' }).success).toBe(false);
        expect(
            VenueEventSubscriptionParamsSchema.safeParse({ id: UUID, eventId: UUID }).success
        ).toBe(true);
        expect(
            VenueEventSubscriptionParamsSchema.safeParse({ id: UUID, eventId: 'x' }).success
        ).toBe(false);
    });
});

describe('VenueNotificationStateSchema', () => {
    it('parses the one-call state of a venue page', () => {
        const parsed = VenueNotificationStateSchema.parse({
            following: true,
            subscribedEventIds: [UUID]
        });
        expect(parsed).toEqual({
            following: true,
            subscribedEventIds: [UUID],
            unsendableEventIds: [],
            reminderDates: {}
        });
    });

    it('parses unsendableEventIds (HOS-3207) and rejects a non-uuid one', () => {
        const parsed = VenueNotificationStateSchema.parse({
            following: false,
            subscribedEventIds: [],
            unsendableEventIds: [UUID]
        });
        expect(parsed.unsendableEventIds).toEqual([UUID]);
        expect(
            VenueNotificationStateSchema.safeParse({
                following: false,
                subscribedEventIds: [],
                unsendableEventIds: ['x']
            }).success
        ).toBe(false);
    });

    it('rejects a non-uuid event id', () => {
        expect(
            VenueNotificationStateSchema.safeParse({ following: false, subscribedEventIds: ['x'] })
                .success
        ).toBe(false);
    });
});

describe('VenueNotificationMineSchema', () => {
    it('parses follows and subscriptions with the paused flag and the schedule hint', () => {
        const parsed = VenueNotificationMineSchema.parse({
            follows: [
                {
                    id: UUID,
                    venueId: UUID,
                    venueName: 'Bar',
                    venueSlug: 'bar',
                    paused: true,
                    createdAt: '2026-12-01T00:00:00Z'
                }
            ],
            eventSubscriptions: [
                {
                    id: UUID,
                    venueId: UUID,
                    venueName: 'Bar',
                    venueSlug: 'bar',
                    eventId: UUID,
                    eventTitle: 'Noche',
                    recurrence: 'weekly',
                    date: null,
                    weekday: 5,
                    startTime: '23:00',
                    paused: false,
                    createdAt: '2026-12-01T00:00:00Z'
                }
            ]
        });
        expect(parsed.follows[0]?.paused).toBe(true);
        expect(parsed.eventSubscriptions[0]?.weekday).toBe(5);
    });
});

describe('VenueFollowerSummarySchema', () => {
    it('holds exactly two counts', () => {
        expect(VenueFollowerSummarySchema.parse({ followers: 3, eventSubscribers: 0 })).toEqual({
            followers: 3,
            eventSubscribers: 0
        });
    });

    it('refuses any extra key, so an id or an email can never ride along', () => {
        expect(
            VenueFollowerSummarySchema.safeParse({
                followers: 1,
                eventSubscribers: 1,
                userIds: [UUID]
            }).success
        ).toBe(false);
        expect(Object.keys(VenueFollowerSummarySchema.shape).sort()).toEqual([
            'eventSubscribers',
            'followers'
        ]);
    });

    it('refuses negative or fractional counts', () => {
        expect(
            VenueFollowerSummarySchema.safeParse({ followers: -1, eventSubscribers: 0 }).success
        ).toBe(false);
        expect(
            VenueFollowerSummarySchema.safeParse({ followers: 1.5, eventSubscribers: 0 }).success
        ).toBe(false);
    });
});

describe('VenueNotificationAudiencePageSchema', () => {
    it('bounds the page size', () => {
        expect(VenueNotificationAudiencePageSchema.safeParse({ limit: 0 }).success).toBe(false);
        expect(
            VenueNotificationAudiencePageSchema.safeParse({
                limit: VENUE_NOTIFICATION_AUDIENCE_PAGE_MAX + 1
            }).success
        ).toBe(false);
        expect(
            VenueNotificationAudiencePageSchema.safeParse({ limit: 50, afterId: UUID }).success
        ).toBe(true);
    });
});
