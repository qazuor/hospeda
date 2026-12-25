/**
 * HOS-2266: the venue notification routes (follow, "Avisame", state, Mi cuenta,
 * owner summary).
 *
 * Mounts the real routes and the real error handler and replaces only the service
 * (its behaviour has its own integration suite in service-core). What is under
 * test here: the contract order (401, 403 email, 400 shape), the status and
 * `reason` mapping of the service errors, that `details.reason` is present, and
 * that the summary route answers only counts.
 */
import { PermissionEnum, ServiceErrorCode } from '@repo/schemas';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '../../../src/types.js';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const VENUE_ID = '22222222-2222-4222-8222-222222222222';
const EVENT_ID = '33333333-3333-4333-8333-333333333333';

const mocks = vi.hoisted(() => ({
    followVenue: vi.fn(),
    unfollowVenue: vi.fn(),
    subscribeToEvent: vi.fn(),
    unsubscribeFromEvent: vi.fn(),
    getNotificationState: vi.fn(),
    listMine: vi.fn(),
    getOwnerFollowerSummary: vi.fn()
}));

vi.mock('@repo/service-core', async (importActual) => {
    const actual = await importActual<typeof import('@repo/service-core')>();
    return {
        ...actual,
        VenueNotificationSubscriptionService: class {
            followVenue = mocks.followVenue;
            unfollowVenue = mocks.unfollowVenue;
            subscribeToEvent = mocks.subscribeToEvent;
            unsubscribeFromEvent = mocks.unsubscribeFromEvent;
            getNotificationState = mocks.getNotificationState;
            listMine = mocks.listMine;
            getOwnerFollowerSummary = mocks.getOwnerFollowerSummary;
        }
    };
});

vi.mock('../../../src/utils/logger.js', () => ({
    apiLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}));

const routes = {
    putFollow: (await import('../../../src/routes/venue-notification/putFollow.js'))
        .protectedPutVenueFollowRoute,
    deleteFollow: (await import('../../../src/routes/venue-notification/deleteFollow.js'))
        .protectedDeleteVenueFollowRoute,
    putSubscription: (await import('../../../src/routes/venue-notification/putSubscription.js'))
        .protectedPutVenueEventSubscriptionRoute,
    deleteSubscription: (
        await import('../../../src/routes/venue-notification/deleteSubscription.js')
    ).protectedDeleteVenueEventSubscriptionRoute,
    state: (await import('../../../src/routes/venue-notification/getState.js'))
        .protectedGetVenueNotificationStateRoute,
    mine: (await import('../../../src/routes/venue-notification/listMine.js'))
        .protectedListMyVenueNotificationsRoute,
    summary: (await import('../../../src/routes/venue-notification/getFollowersSummary.js'))
        .protectedGetVenueFollowersSummaryRoute
};
const { createErrorHandler } = await import('../../../src/middlewares/response.js');

type ActorArgs = { actorId?: string; emailVerified?: boolean; guest?: boolean };

function appFor(route: unknown, args: ActorArgs = {}) {
    const app = new Hono<AppBindings>();
    app.onError(createErrorHandler());
    app.use((context, next) => {
        context.set('actor', {
            id: args.guest ? '00000000-0000-4000-8000-000000000000' : (args.actorId ?? USER_ID),
            roles: args.guest ? ['GUEST'] : [],
            permissions: [PermissionEnum.ACCESS_API_PUBLIC],
            emailVerified: args.emailVerified ?? true
        } as never);
        return next();
    });
    app.route('/', route as never);
    return app;
}

const followPath = `/${VENUE_ID}/follow`;
const subPath = `/${VENUE_ID}/events/${EVENT_ID}/subscription`;

beforeEach(() => {
    vi.clearAllMocks();
});

describe('contract order', () => {
    const cases = [
        ['PUT follow', 'putFollow', followPath, 'PUT', 'followVenue'],
        ['DELETE follow', 'deleteFollow', followPath, 'DELETE', 'unfollowVenue'],
        ['PUT subscription', 'putSubscription', subPath, 'PUT', 'subscribeToEvent'],
        ['DELETE subscription', 'deleteSubscription', subPath, 'DELETE', 'unsubscribeFromEvent'],
        ['GET state', 'state', `/${VENUE_ID}/notification-state`, 'GET', 'getNotificationState'],
        [
            'GET summary',
            'summary',
            `/${VENUE_ID}/followers/summary`,
            'GET',
            'getOwnerFollowerSummary'
        ],
        ['GET mine', 'mine', '/', 'GET', 'listMine']
    ] as const;

    it.each(cases)('%s: 401 without a session', async (_n, key, path, method, fn) => {
        const response = await appFor(routes[key], { guest: true }).request(path, { method });

        expect(response.status).toBe(401);
        expect(mocks[fn]).not.toHaveBeenCalled();
    });

    it.each(
        cases
    )('%s: 403 EMAIL_NOT_VERIFIED for an unverified account', async (_n, key, path, method, fn) => {
        const response = await appFor(routes[key], { emailVerified: false }).request(path, {
            method
        });
        const body = await response.json();

        expect(response.status).toBe(403);
        expect(body.error.code).toBe('EMAIL_NOT_VERIFIED');
        expect(mocks[fn]).not.toHaveBeenCalled();
    });

    it.each(
        cases.filter(([, , path]) => path !== '/')
    )('%s: 400 for a non uuid id, before the service', async (_n, key, path, method, fn) => {
        const bad = path.replace(VENUE_ID, 'not-a-uuid');

        const response = await appFor(routes[key]).request(bad, { method });

        expect(response.status).toBe(400);
        expect(mocks[fn]).not.toHaveBeenCalled();
    });

    it('400 for a non uuid event id', async () => {
        const response = await appFor(routes.putSubscription).request(
            `/${VENUE_ID}/events/nope/subscription`,
            { method: 'PUT' }
        );

        expect(response.status).toBe(400);
        expect(mocks.subscribeToEvent).not.toHaveBeenCalled();
    });
});

describe('follow', () => {
    it('PUT answers 200 { following: true } and is idempotent', async () => {
        mocks.followVenue.mockResolvedValue({ data: { following: true } });
        const app = appFor(routes.putFollow);

        const first = await app.request(followPath, { method: 'PUT' });
        const second = await app.request(followPath, { method: 'PUT' });

        expect(first.status).toBe(200);
        expect(second.status).toBe(200);
        expect((await second.json()).data).toEqual({ following: true });
        expect(mocks.followVenue.mock.calls[0]?.[0]).toMatchObject({
            venueId: VENUE_ID,
            actor: { id: USER_ID }
        });
    });

    it('422 with reason NOTIFICATIONS_NOT_AVAILABLE in error.reason AND details.reason', async () => {
        mocks.followVenue.mockResolvedValue({
            error: {
                code: ServiceErrorCode.VALIDATION_ERROR,
                message: 'Notifications are not available for this venue',
                reason: 'NOTIFICATIONS_NOT_AVAILABLE'
            }
        });

        const response = await appFor(routes.putFollow).request(followPath, { method: 'PUT' });
        const body = await response.json();

        expect(response.status).toBe(422);
        expect(body.error.reason).toBe('NOTIFICATIONS_NOT_AVAILABLE');
        expect(body.error.details.reason).toBe('NOTIFICATIONS_NOT_AVAILABLE');
    });

    it('422 when the owner follows their own venue (details.reason kept)', async () => {
        mocks.followVenue.mockResolvedValue({
            error: {
                code: ServiceErrorCode.VALIDATION_ERROR,
                message: 'The owner cannot follow their own venue',
                details: { reason: 'OWNER_CANNOT_FOLLOW' }
            }
        });

        const response = await appFor(routes.putFollow).request(followPath, { method: 'PUT' });
        const body = await response.json();

        expect(response.status).toBe(422);
        expect(body.error.details.reason).toBe('OWNER_CANNOT_FOLLOW');
    });

    it('404 for a venue that is missing or unpublished', async () => {
        mocks.followVenue.mockResolvedValue({
            error: { code: ServiceErrorCode.NOT_FOUND, message: 'venue not found' }
        });

        const response = await appFor(routes.putFollow).request(followPath, { method: 'PUT' });

        expect(response.status).toBe(404);
    });

    it('403 LIMIT_REACHED with limitKey, counts and the cap reason', async () => {
        mocks.followVenue.mockResolvedValue({
            error: {
                code: ServiceErrorCode.LIMIT_REACHED,
                message: 'Follow limit reached',
                details: { limitKey: 'venue_follows_per_user', currentCount: 100, maxAllowed: 100 },
                reason: 'VENUE_FOLLOWS_CAP_REACHED'
            }
        });

        const response = await appFor(routes.putFollow).request(followPath, { method: 'PUT' });
        const body = await response.json();

        expect(response.status).toBe(403);
        expect(body.error.code).toBe('LIMIT_REACHED');
        expect(body.error.reason).toBe('VENUE_FOLLOWS_CAP_REACHED');
        expect(body.error.details).toMatchObject({ currentCount: 100, maxAllowed: 100 });
    });

    it('DELETE works for a venue whose gate is false (the route never asks the gate)', async () => {
        mocks.unfollowVenue.mockResolvedValue({ data: { following: false } });
        const app = appFor(routes.deleteFollow);

        const first = await app.request(followPath, { method: 'DELETE' });
        const second = await app.request(followPath, { method: 'DELETE' });

        expect(first.status).toBe(200);
        expect(second.status).toBe(200);
        expect((await first.json()).data).toEqual({ following: false });
    });
});

describe('event subscription ("Avisame")', () => {
    it('PUT answers 200 { subscribed: true } twice (idempotent)', async () => {
        mocks.subscribeToEvent.mockResolvedValue({ data: { subscribed: true } });
        const app = appFor(routes.putSubscription);

        const first = await app.request(subPath, { method: 'PUT' });
        const second = await app.request(subPath, { method: 'PUT' });

        expect(first.status).toBe(200);
        expect(second.status).toBe(200);
        expect(mocks.subscribeToEvent.mock.calls[0]?.[0]).toMatchObject({
            venueId: VENUE_ID,
            eventId: EVENT_ID
        });
    });

    it('404 for an event of another venue', async () => {
        mocks.subscribeToEvent.mockResolvedValue({
            error: { code: ServiceErrorCode.NOT_FOUND, message: 'venueEvent not found' }
        });

        const response = await appFor(routes.putSubscription).request(subPath, { method: 'PUT' });

        expect(response.status).toBe(404);
    });

    it('422 NOTIFICATIONS_NOT_AVAILABLE and 403 cap reached', async () => {
        mocks.subscribeToEvent.mockResolvedValueOnce({
            error: {
                code: ServiceErrorCode.VALIDATION_ERROR,
                message: 'x',
                reason: 'NOTIFICATIONS_NOT_AVAILABLE'
            }
        });
        mocks.subscribeToEvent.mockResolvedValueOnce({
            error: {
                code: ServiceErrorCode.LIMIT_REACHED,
                message: 'x',
                details: {
                    limitKey: 'venue_event_subscriptions_per_user',
                    currentCount: 200,
                    maxAllowed: 200
                },
                reason: 'VENUE_EVENT_SUBSCRIPTIONS_CAP_REACHED'
            }
        });
        const app = appFor(routes.putSubscription);

        const gate = await app.request(subPath, { method: 'PUT' });
        const cap = await app.request(subPath, { method: 'PUT' });

        expect(gate.status).toBe(422);
        expect((await gate.json()).error.details.reason).toBe('NOTIFICATIONS_NOT_AVAILABLE');
        expect(cap.status).toBe(403);
    });

    it('409 REMINDER_TOO_LATE when the reminder can no longer be sent (HOS-3207)', async () => {
        mocks.subscribeToEvent.mockResolvedValue({
            error: {
                code: ServiceErrorCode.ALREADY_EXISTS,
                message: 'The reminder of this event can no longer be sent',
                details: { reason: 'REMINDER_TOO_LATE' },
                reason: 'REMINDER_TOO_LATE'
            }
        });

        const response = await appFor(routes.putSubscription).request(subPath, { method: 'PUT' });

        expect(response.status).toBe(409);
        const { error } = await response.json();
        expect(error.code).toBe('REMINDER_TOO_LATE');
        expect(error.reason).toBe('REMINDER_TOO_LATE');
    });

    it('DELETE answers 200 { subscribed: false }', async () => {
        mocks.unsubscribeFromEvent.mockResolvedValue({ data: { subscribed: false } });

        const response = await appFor(routes.deleteSubscription).request(subPath, {
            method: 'DELETE'
        });

        expect(response.status).toBe(200);
        expect((await response.json()).data).toEqual({ subscribed: false });
    });
});

describe('state and Mi cuenta', () => {
    it('returns the one-call state', async () => {
        mocks.getNotificationState.mockResolvedValue({
            data: { following: true, subscribedEventIds: [EVENT_ID] }
        });

        const response = await appFor(routes.state).request(`/${VENUE_ID}/notification-state`);

        expect(response.status).toBe(200);
        expect((await response.json()).data).toEqual({
            following: true,
            subscribedEventIds: [EVENT_ID],
            unsendableEventIds: [],
            reminderDates: {}
        });
    });

    it('404 state for a venue that is not published', async () => {
        mocks.getNotificationState.mockResolvedValue({
            error: { code: ServiceErrorCode.NOT_FOUND, message: 'venue not found' }
        });

        const response = await appFor(routes.state).request(`/${VENUE_ID}/notification-state`);

        expect(response.status).toBe(404);
    });

    it('lists the caller own notifications with paused', async () => {
        mocks.listMine.mockResolvedValue({
            data: {
                follows: [
                    {
                        id: EVENT_ID,
                        venueId: VENUE_ID,
                        venueName: 'Bar',
                        venueSlug: 'bar',
                        paused: true,
                        createdAt: new Date('2026-01-01T00:00:00Z')
                    }
                ],
                eventSubscriptions: []
            }
        });

        const response = await appFor(routes.mine).request('/');
        const body = await response.json();

        expect(response.status).toBe(200);
        expect(body.data.follows[0].paused).toBe(true);
        expect(mocks.listMine.mock.calls[0]?.[0].actor.id).toBe(USER_ID);
    });
});

describe('owner summary', () => {
    const url = `/${VENUE_ID}/followers/summary`;

    it('answers only the two counts', async () => {
        mocks.getOwnerFollowerSummary.mockResolvedValue({
            data: { followers: 7, eventSubscribers: 3 }
        });

        const response = await appFor(routes.summary).request(url);
        const body = await response.json();

        expect(response.status).toBe(200);
        expect(body.data).toEqual({ followers: 7, eventSubscribers: 3 });
    });

    it('never lets a user id or an email out, even if the service leaked them (strict schema)', async () => {
        mocks.getOwnerFollowerSummary.mockResolvedValue({
            data: { followers: 7, eventSubscribers: 3, userIds: [USER_ID], emails: ['a@b.test'] }
        });

        const response = await appFor(routes.summary).request(url);
        const text = await response.text();

        expect(response.status).not.toBe(200);
        expect(text).not.toContain(USER_ID);
        expect(text).not.toContain('a@b.test');
    });

    it('404 for a venue that is not the caller own, never 403', async () => {
        mocks.getOwnerFollowerSummary.mockResolvedValue({
            error: { code: ServiceErrorCode.NOT_FOUND, message: 'venue not found' }
        });

        const response = await appFor(routes.summary).request(url);

        expect(response.status).toBe(404);
    });

    it('403 ENTITLEMENT_REQUIRED for an owner without the key', async () => {
        mocks.getOwnerFollowerSummary.mockResolvedValue({
            error: {
                code: ServiceErrorCode.ENTITLEMENT_REQUIRED,
                message: 'Entitlement required',
                details: { entitlementKey: 'venue_event_notifications' }
            }
        });

        const response = await appFor(routes.summary).request(url);
        const body = await response.json();

        expect(response.status).toBe(403);
        expect(body.error.code).toBe('ENTITLEMENT_REQUIRED');
    });
});
