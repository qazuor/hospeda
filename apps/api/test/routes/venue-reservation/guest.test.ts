/**
 * HOS-2275 (T-5): the guest's reservation routes.
 *
 * `POST /protected/venue-reservations`, `GET /protected/me/venue-reservations`
 * and `POST /protected/me/venue-reservations/:id/cancel`, over the real
 * `VenueReservationService` and in-memory models. Only the emails are replaced.
 *
 * Covers AC-1, AC-3, AC-5 (the request emails), AC-8, AC-9, AC-10, AC-11,
 * AC-12, AC-13 and the error-contract order (401, 403, 400, 404, then 409).
 */
import {
    EntitlementKeyEnum,
    RoleEnum,
    VenueReservationStatusEnum as S,
    ServiceErrorCode
} from '@repo/schemas';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '../../../src/types';
import {
    effectiveSetOf,
    GUEST,
    NOW_ISO,
    OTHER_GUEST,
    OTHER_VENUE,
    OWNER,
    requestBody,
    resetWorld,
    setCapacity,
    VENUE,
    world
} from './harness';

const mocks = vi.hoisted(() => ({
    effectiveSet: vi.fn(),
    requested: vi.fn(async () => undefined),
    cancelledByGuest: vi.fn(async () => undefined),
    groupCancelled: vi.fn(async () => undefined),
    groupJoined: vi.fn(async () => undefined)
}));

vi.mock('@repo/service-core', async (original) =>
    (await import('./harness')).serviceCoreMock(await original())
);
vi.mock('../../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({ effectiveSet: mocks.effectiveSet })
}));
vi.mock('../../../src/lib/venue-reservation-notifications', () => ({
    notifyReservationRequested: mocks.requested,
    notifyReservationAccepted: vi.fn(async () => undefined),
    notifyReservationRejected: vi.fn(async () => undefined),
    notifyReservationExpired: vi.fn(async () => undefined),
    notifyReservationCancelledByVenue: vi.fn(async () => undefined),
    notifyReservationCancelledByGuest: mocks.cancelledByGuest,
    notifyGroupCancelled: mocks.groupCancelled,
    notifyGroupJoined: mocks.groupJoined
}));

const { protectedVenueReservationRoutes, protectedMyVenueReservationRoutes } = await import(
    '../../../src/routes/venue-reservation/index'
);
const { createErrorHandler } = await import('../../../src/middlewares/response');

const GUEST_ACTOR_ID = '00000000-0000-4000-8000-000000000000';
let actorId = GUEST;
let emailVerified = true;
let ownerKeys: string[] = [];

function app() {
    const result = new Hono<AppBindings>();
    result.onError(createErrorHandler());
    result.use((c, next) => {
        c.set(
            'actor',
            actorId === GUEST_ACTOR_ID
                ? ({ id: actorId, roles: [RoleEnum.GUEST], permissions: [] } as never)
                : ({
                      id: actorId,
                      roles: [RoleEnum.USER],
                      permissions: [],
                      emailVerified,
                      name: 'Lucía'
                  } as never)
        );
        return next();
    });
    result.route('/api/v1/protected/venue-reservations', protectedVenueReservationRoutes);
    result.route('/api/v1/protected/me/venue-reservations', protectedMyVenueReservationRoutes);
    return result;
}

const REQUEST_URL = '/api/v1/protected/venue-reservations';
const MINE_URL = '/api/v1/protected/me/venue-reservations';

const post = (url: string, body: unknown = {}) =>
    app().request(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body)
    });

async function seed(over: Record<string, unknown> = {}) {
    return world.reservations.create({
        venueId: VENUE,
        userId: GUEST,
        kind: 'TABLE',
        reservationDate: '2026-12-26',
        reservationTime: '21:00:00',
        partySize: 4,
        status: S.CONFIRMED,
        contactName: 'Lucía',
        contactPhone: '+5493442123456',
        note: null,
        shortCode: 'ABCD1234',
        requestedAt: new Date(NOW_ISO),
        expiresAt: new Date('2026-12-20T15:00:00.000Z'),
        ...over
    } as never);
}

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(NOW_ISO));
    vi.clearAllMocks();
    resetWorld();
    setCapacity(40);
    actorId = GUEST;
    emailVerified = true;
    ownerKeys = [EntitlementKeyEnum.VENUE_RESERVATIONS];
    mocks.effectiveSet.mockImplementation(async ({ userId, vertical }) =>
        effectiveSetOf({ userId, vertical, keys: userId === OWNER ? ownerKeys : [] })
    );
});

afterEach(() => {
    vi.useRealTimers();
});

describe('POST /protected/venue-reservations', () => {
    it('AC-5: creates a REQUESTED reservation and sends the request emails once', async () => {
        // Act
        const response = await post(REQUEST_URL, requestBody());
        const text = await response.text();
        const body = JSON.parse(text).data.reservation;

        // Assert
        expect(response.status).toBe(201);
        expect(body).toMatchObject({
            status: S.REQUESTED,
            kind: 'TABLE',
            partySize: 2,
            reservationDate: '2026-12-26',
            reservationTime: '21:00',
            contactName: 'Lucía',
            contactPhone: '+5493442123456',
            venueName: 'Parrilla Don José'
        });
        expect(body.shortCode).toMatch(/^CODE/);
        expect(world.reservations.rows.size).toBe(1);
        expect(mocks.requested).toHaveBeenCalledTimes(1);
        expect(text).not.toMatch(/email/i);
        expect(text).not.toContain(OWNER);
    });

    it('AC-10: 401 without a session, 403 EMAIL_NOT_VERIFIED with an unverified email', async () => {
        // Arrange
        actorId = GUEST_ACTOR_ID;
        const anonymous = await post(REQUEST_URL, requestBody());
        actorId = GUEST;
        emailVerified = false;

        // Act
        const unverified = await post(REQUEST_URL, requestBody());

        // Assert
        expect(anonymous.status).toBe(401);
        expect(unverified.status).toBe(403);
        expect((await unverified.json()).error.code).toBe(ServiceErrorCode.EMAIL_NOT_VERIFIED);
        expect(world.reservations.rows.size).toBe(0);
    });

    it('answers 403 before 400: an unverified account with a broken body is told to verify', async () => {
        // Arrange
        emailVerified = false;

        // Act
        const response = await post(REQUEST_URL, { nonsense: true });

        // Assert
        expect(response.status).toBe(403);
    });

    it('AC-1: a VIP request at a food-only venue is 400 KIND_NOT_ALLOWED_FOR_BUSINESS_LINE', async () => {
        // Arrange
        world.businessLines = ['food'];

        // Act
        const vip = await post(REQUEST_URL, requestBody({ kind: 'VIP' }));
        const table = await post(REQUEST_URL, requestBody({ kind: 'TABLE' }));

        // Assert
        expect(vip.status).toBe(400);
        const error = (await vip.json()).error;
        expect(error.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        expect(error.details).toEqual({ reason: 'KIND_NOT_ALLOWED_FOR_BUSINESS_LINE' });
        expect(table.status).toBe(201);
    });

    it('AC-1: a TABLE request at a nightlife-only venue is refused the same way', async () => {
        // Arrange
        world.businessLines = ['nightlife'];

        // Act
        const response = await post(REQUEST_URL, requestBody({ kind: 'TABLE' }));

        // Assert
        expect(response.status).toBe(400);
        expect((await response.json()).error.details.reason).toBe(
            'KIND_NOT_ALLOWED_FOR_BUSINESS_LINE'
        );
    });

    it('AC-3: with 8 of 10 held, 4 people are 409 NO_AVAILABILITY and 2 are accepted', async () => {
        // Arrange
        setCapacity(10);
        await seed({ partySize: 8, userId: OTHER_GUEST, shortCode: 'HELD0001' });

        // Act
        const tooMany = await post(REQUEST_URL, requestBody({ partySize: 4 }));
        const fits = await post(REQUEST_URL, requestBody({ partySize: 2 }));

        // Assert
        expect(tooMany.status).toBe(409);
        const error = (await tooMany.json()).error;
        expect(error.code).toBe(ServiceErrorCode.ALREADY_EXISTS);
        expect(error.details).toEqual({ reason: 'NO_AVAILABILITY' });
        expect(fits.status).toBe(201);
    });

    it.each([
        ['zero', 0],
        ['over fifty', 51],
        ['a fraction', 2.5]
    ])('AC-11: a party of %s is 400', async (_name, partySize) => {
        // Act
        const response = await post(REQUEST_URL, requestBody({ partySize }));

        // Assert
        expect(response.status).toBe(400);
        expect(world.reservations.rows.size).toBe(0);
    });

    it('AC-11: a party larger than the capacity is 400 PARTY_SIZE_EXCEEDS_CAPACITY', async () => {
        // Arrange
        setCapacity(5);

        // Act
        const response = await post(REQUEST_URL, requestBody({ partySize: 6 }));

        // Assert
        expect(response.status).toBe(400);
        expect((await response.json()).error.details.reason).toBe('PARTY_SIZE_EXCEEDS_CAPACITY');
    });

    it('AC-12: a double click creates one row and the second is 409 DUPLICATE_REQUEST', async () => {
        // Act
        const first = await post(REQUEST_URL, requestBody());
        const second = await post(REQUEST_URL, requestBody());

        // Assert
        expect(first.status).toBe(201);
        expect(second.status).toBe(409);
        expect((await second.json()).error.details.reason).toBe('DUPLICATE_REQUEST');
        expect(world.reservations.rows.size).toBe(1);
        expect(mocks.requested).toHaveBeenCalledTimes(1);
    });

    it('AC-13: a fourth pending request at the same venue is 409 PENDING_LIMIT_REACHED', async () => {
        // Act
        const statuses: number[] = [];
        for (const time of ['19:00', '20:00', '21:00', '22:00']) {
            statuses.push((await post(REQUEST_URL, requestBody({ time }))).status);
        }

        // Assert
        expect(statuses).toEqual([201, 201, 201, 409]);
    });

    it('is 409 RESERVATIONS_DISABLED, creating nothing, when the owner plan lacks venue_reservations', async () => {
        // Arrange
        ownerKeys = [];

        // Act
        const response = await post(REQUEST_URL, requestBody());
        const parsed = JSON.parse(await response.text());

        // Assert
        expect(response.status).toBe(409);
        expect(parsed.error.details.reason).toBe('RESERVATIONS_DISABLED');
        expect(mocks.requested).not.toHaveBeenCalled();
    });

    it('is 409 RESERVATIONS_DISABLED when the owner effective set cannot be read (fail closed)', async () => {
        // Arrange
        mocks.effectiveSet.mockRejectedValue(new Error('db down'));

        // Act
        const response = await post(REQUEST_URL, requestBody());

        // Assert
        expect(response.status).toBe(409);
        expect(mocks.requested).not.toHaveBeenCalled();
    });

    it('is 409 RESERVATIONS_DISABLED while the venue paused them', async () => {
        // Arrange
        setCapacity(40, false);

        // Act
        const response = await post(REQUEST_URL, requestBody());

        // Assert
        expect(response.status).toBe(409);
        expect((await response.json()).error.details.reason).toBe('RESERVATIONS_DISABLED');
    });

    it.each([
        ['the past', '2026-12-18'],
        ['less than two hours away', '2026-12-19'],
        ['more than sixty days away', '2027-03-01']
    ])('is 400 OUTSIDE_BOOKING_WINDOW for a date in %s', async (_name, date) => {
        // Act
        const response = await post(REQUEST_URL, requestBody({ date, time: '13:00' }));

        // Assert
        expect(response.status).toBe(400);
        expect((await response.json()).error.details.reason).toBe('OUTSIDE_BOOKING_WINDOW');
    });

    it.each([
        ['an injected status', { status: 'CONFIRMED' }],
        ['an injected account id', { userId: OWNER }],
        ['a phone without country code', { phone: '3442123456' }],
        ['a malformed venue id', { venueId: 'nope' }],
        ['an unknown kind', { kind: 'BOOTH' }]
    ])('is 400 for %s', async (_name, over) => {
        // Act
        const response = await post(REQUEST_URL, requestBody(over));

        // Assert
        expect(response.status).toBe(400);
        expect(world.reservations.rows.size).toBe(0);
    });

    it('is 404 for a venue that does not exist or is not published', async () => {
        // Arrange
        const unknown = await post(
            REQUEST_URL,
            requestBody({ venueId: '77777777-7777-4777-8777-777777777777' })
        );
        world.publicationStatus = 'DRAFT';

        // Act
        const draft = await post(REQUEST_URL, requestBody());

        // Assert
        expect(unknown.status).toBe(404);
        expect(draft.status).toBe(404);
    });
});

describe('GET /protected/me/venue-reservations', () => {
    it('lists only the caller own reservations, with the venue name', async () => {
        // Arrange
        await seed({ shortCode: 'MINE0001' });
        await seed({ userId: OTHER_GUEST, shortCode: 'THEIRS01' });

        // Act
        const response = await app().request(MINE_URL);
        const text = await response.text();
        const items = JSON.parse(text).data.items;

        // Assert
        expect(response.status).toBe(200);
        expect(items).toHaveLength(1);
        expect(items[0]).toMatchObject({ shortCode: 'MINE0001', venueName: 'Parrilla Don José' });
        expect(text).not.toContain('THEIRS01');
        expect(text).not.toMatch(/email/i);
    });

    it('AC-10: 401 without a session and 403 EMAIL_NOT_VERIFIED when unverified', async () => {
        // Arrange
        actorId = GUEST_ACTOR_ID;
        const anonymous = await app().request(MINE_URL);
        actorId = GUEST;
        emailVerified = false;

        // Act
        const unverified = await app().request(MINE_URL);

        // Assert
        expect(anonymous.status).toBe(401);
        expect(unverified.status).toBe(403);
        expect((await unverified.json()).error.code).toBe(ServiceErrorCode.EMAIL_NOT_VERIFIED);
    });
});

describe('POST /protected/me/venue-reservations/:id/cancel', () => {
    it('cancels up to two hours before and tells the venue', async () => {
        // Arrange
        const row = await seed();

        // Act
        const response = await post(`${MINE_URL}/${row.id}/cancel`);

        // Assert
        expect(response.status).toBe(200);
        expect((await response.json()).data.reservation.status).toBe(S.CANCELLED_BY_GUEST);
        expect(mocks.cancelledByGuest).toHaveBeenCalledTimes(1);
    });

    it('AC-8: inside the last two hours it is 409 TOO_LATE_TO_CANCEL and nothing changes', async () => {
        // Arrange: noon in Buenos Aires now, arrival at 13:30 the same day.
        const row = await seed({ reservationDate: '2026-12-19', reservationTime: '13:30:00' });

        // Act
        const response = await post(`${MINE_URL}/${row.id}/cancel`);

        // Assert
        expect(response.status).toBe(409);
        const error = (await response.json()).error;
        expect(error.code).toBe(ServiceErrorCode.ALREADY_EXISTS);
        expect(error.details).toEqual({ reason: 'TOO_LATE_TO_CANCEL' });
        expect(world.reservations.rows.get(row.id)?.status).toBe(S.CONFIRMED);
        expect(mocks.cancelledByGuest).not.toHaveBeenCalled();
    });

    it('AC-9: a reservation of another user, or one that does not exist, is 404', async () => {
        // Arrange
        const theirs = await seed({ userId: OTHER_GUEST });

        // Act
        const foreign = await post(`${MINE_URL}/${theirs.id}/cancel`);
        const missing = await post(`${MINE_URL}/99999999-9999-4999-8999-999999999999/cancel`);

        // Assert
        expect(foreign.status).toBe(404);
        expect(missing.status).toBe(404);
        expect(world.reservations.rows.get(theirs.id)?.status).toBe(S.CONFIRMED);
    });

    it('is 409 INVALID_TRANSITION on a reservation that already ended, and 400 on a bad id', async () => {
        // Arrange
        const done = await seed({ status: S.REJECTED });

        // Act
        const ended = await post(`${MINE_URL}/${done.id}/cancel`);
        const malformed = await post(`${MINE_URL}/nope/cancel`);

        // Assert
        expect(ended.status).toBe(409);
        expect((await ended.json()).error.details.reason).toBe('INVALID_TRANSITION');
        expect(malformed.status).toBe(400);
    });

    it('AC-10: 401 without a session', async () => {
        // Arrange
        actorId = GUEST_ACTOR_ID;

        // Act
        const response = await post(`${MINE_URL}/99999999-9999-4999-8999-999999999999/cancel`);

        // Assert
        expect(response.status).toBe(401);
    });
});

describe('another venue does not interfere', () => {
    it('counts the night per venue', async () => {
        // Arrange
        setCapacity(10);
        setCapacity(10, true, OTHER_VENUE);
        await seed({ partySize: 10, userId: OTHER_GUEST, shortCode: 'FULL0001' });

        // Act
        const full = await post(REQUEST_URL, requestBody({ partySize: 1 }));
        const other = await post(REQUEST_URL, requestBody({ partySize: 1, venueId: OTHER_VENUE }));

        // Assert
        expect(full.status).toBe(409);
        expect(other.status).toBe(201);
    });
});
