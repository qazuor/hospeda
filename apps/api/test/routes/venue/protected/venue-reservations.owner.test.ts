/**
 * HOS-2275 (T-4): the venue owner's reservation routes.
 *
 * Settings (`GET|PUT /venues/:id/reservation-settings`), the day panel
 * (`GET /venues/:id/reservations`) and the five transitions. They run the real
 * `VenueReservationService` over in-memory models; the listing-access ports and
 * the emails are the only replaced collaborators.
 *
 * Covers: AC-2 (403 without the key), AC-6 (accept twice), AC-9 (foreign is 404),
 * AC-14 (a downgraded owner keeps handling what exists), AC-17 (the email never
 * leaves, the no-show count is computed) and the error-contract order.
 */
import {
    EntitlementKeyEnum,
    PermissionEnum,
    PublicationStatusEnum,
    RoleEnum,
    VenueReservationStatusEnum as S,
    ServiceErrorCode
} from '@repo/schemas';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '../../../../src/types';
import {
    effectiveSetOf,
    GUEST,
    NOW_ISO,
    OTHER_GUEST,
    OTHER_VENUE,
    OWNER,
    resetWorld,
    STRANGER,
    setCapacity,
    VENUE,
    world
} from '../../venue-reservation/harness';

const mocks = vi.hoisted(() => ({
    loadFacts: vi.fn(),
    effectiveSet: vi.fn(),
    accepted: vi.fn(async () => undefined),
    rejected: vi.fn(async () => undefined),
    cancelledByVenue: vi.fn(async () => undefined),
    groupCancelled: vi.fn(async () => undefined)
}));

vi.mock('@repo/service-core', async (original) =>
    (await import('../../venue-reservation/harness')).serviceCoreMock(await original())
);
vi.mock('../../../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({
        loadFacts: mocks.loadFacts,
        billing: { coverage: async () => ({ covered: true, sources: [{ type: 'BASE' }] }) },
        effectiveSet: mocks.effectiveSet
    })
}));
vi.mock('../../../../src/lib/venue-reservation-notifications', () => ({
    notifyReservationRequested: vi.fn(async () => undefined),
    notifyReservationAccepted: mocks.accepted,
    notifyReservationRejected: mocks.rejected,
    notifyReservationExpired: vi.fn(async () => undefined),
    notifyReservationCancelledByVenue: mocks.cancelledByVenue,
    notifyReservationCancelledByGuest: vi.fn(async () => undefined),
    notifyGroupCancelled: mocks.groupCancelled,
    notifyGroupJoined: vi.fn(async () => undefined)
}));

const { protectedVenueRoutes } = await import('../../../../src/routes/venue/protected/index');
const { createErrorHandler } = await import('../../../../src/middlewares/response');

const GUEST_ACTOR_ID = '00000000-0000-4000-8000-000000000000';
let actorId = OWNER;
let planKeys: string[] = [];

const BASE_PLAN = [EntitlementKeyEnum.EDIT_VENUE_INFO];
const FULL_PLAN = [...BASE_PLAN, EntitlementKeyEnum.VENUE_RESERVATIONS];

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
                      roles: [RoleEnum.HOST],
                      permissions: [PermissionEnum.VENUE_EDIT_OWN],
                      emailVerified: true
                  } as never)
        );
        return next();
    });
    result.route('/api/v1/protected/venues', protectedVenueRoutes);
    return result;
}

const base = (venueId = VENUE) => `/api/v1/protected/venues/${venueId}`;
const json = (body: unknown) => ({
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
});

/** Stores a reservation straight in the fake table. */
async function seed(over: Record<string, unknown> = {}) {
    return world.reservations.create({
        venueId: VENUE,
        userId: GUEST,
        kind: 'TABLE',
        reservationDate: '2026-12-26',
        reservationTime: '21:00:00',
        partySize: 4,
        status: S.REQUESTED,
        contactName: 'Lucía',
        contactPhone: '+5493442123456',
        note: 'Cumpleaños',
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
    actorId = OWNER;
    planKeys = FULL_PLAN;
    mocks.loadFacts.mockImplementation(async () => ({
        facts: {
            ownerId: OWNER,
            publicationStatus: PublicationStatusEnum.PUBLISHED,
            businessLines: ['food', 'nightlife']
        },
        ownerId: OWNER
    }));
    mocks.effectiveSet.mockImplementation(async ({ userId, vertical }) =>
        effectiveSetOf({ userId, vertical, keys: planKeys })
    );
});

afterEach(() => {
    vi.useRealTimers();
});

describe('reservation settings', () => {
    it('AC-2: a plan without venue_reservations cannot set the capacity', async () => {
        // Arrange
        planKeys = BASE_PLAN;

        // Act
        const response = await app().request(`${base()}/reservation-settings`, {
            ...json({ totalCapacity: 40, isEnabled: true }),
            method: 'PUT'
        });

        // Assert
        expect(response.status).toBe(403);
        expect((await response.json()).error).toMatchObject({
            code: ServiceErrorCode.ENTITLEMENT_REQUIRED,
            details: { entitlementKey: EntitlementKeyEnum.VENUE_RESERVATIONS }
        });
        expect(world.settings.size).toBe(1);
        expect(world.settings.get(VENUE)?.totalCapacity).toBe(40);
    });

    it('AC-1: a plan with the key sets the capacity, and the owner reads it back', async () => {
        // Arrange
        world.settings.clear();

        // Act
        const put = await app().request(`${base()}/reservation-settings`, {
            ...json({ totalCapacity: 40 }),
            method: 'PUT'
        });
        const get = await app().request(`${base()}/reservation-settings`);

        // Assert
        expect(put.status).toBe(200);
        expect((await put.json()).data.settings).toEqual({
            venueId: VENUE,
            totalCapacity: 40,
            isEnabled: true,
            allowsGroups: false
        });
        expect((await get.json()).data.settings).toMatchObject({ totalCapacity: 40 });
    });

    it('answers settings null while the venue never configured reservations', async () => {
        // Arrange
        world.settings.clear();

        // Act
        const response = await app().request(`${base()}/reservation-settings`);

        // Assert
        expect(response.status).toBe(200);
        expect((await response.json()).data.settings).toBeNull();
    });

    it('AC-14: after a downgrade the owner still reads the settings but cannot edit them', async () => {
        // Arrange
        planKeys = BASE_PLAN;

        // Act
        const get = await app().request(`${base()}/reservation-settings`);
        const put = await app().request(`${base()}/reservation-settings`, {
            ...json({ totalCapacity: 10 }),
            method: 'PUT'
        });

        // Assert
        expect(get.status).toBe(200);
        expect(put.status).toBe(403);
        expect(world.settings.get(VENUE)?.totalCapacity).toBe(40);
    });

    it.each([
        ['zero', { totalCapacity: 0 }],
        ['above the cap', { totalCapacity: 5001 }],
        ['not an integer', { totalCapacity: 10.5 }],
        ['an injected key', { totalCapacity: 10, status: 'CONFIRMED' }]
    ])('rejects a body with %s as 400', async (_name, body) => {
        // Act
        const response = await app().request(`${base()}/reservation-settings`, {
            ...json(body),
            method: 'PUT'
        });

        // Assert
        expect(response.status).toBe(400);
        expect(world.settings.get(VENUE)?.totalCapacity).toBe(40);
    });

    it('answers 401 without a session, before looking at the body', async () => {
        // Arrange
        actorId = GUEST_ACTOR_ID;

        // Act
        const response = await app().request(`${base()}/reservation-settings`, {
            ...json({ totalCapacity: 0 }),
            method: 'PUT'
        });

        // Assert
        expect(response.status).toBe(401);
    });

    it('AC-9: a venue that is not the caller answers 404, never 403', async () => {
        // Arrange
        actorId = STRANGER;

        // Act
        const get = await app().request(`${base()}/reservation-settings`);
        const put = await app().request(`${base()}/reservation-settings`, {
            ...json({ totalCapacity: 99 }),
            method: 'PUT'
        });

        // Assert
        expect(get.status).toBe(404);
        expect(put.status).toBe(404);
        expect(world.settings.get(VENUE)?.totalCapacity).toBe(40);
    });
});

describe('reservation panel', () => {
    it('reports the pending requests of every date from today on (P-001)', async () => {
        await seed({ reservationDate: '2000-01-01', shortCode: 'PAST0001' });
        await seed({ reservationDate: '2027-01-05', shortCode: 'NEXT0001' });
        await seed({ reservationDate: '2027-01-02', shortCode: 'NEXT0002' });
        await seed({ reservationDate: '2027-01-02', shortCode: 'NEXT0003' });
        await seed({ reservationDate: '2027-01-03', shortCode: 'DONE0001', status: S.CONFIRMED });
        await seed({ reservationDate: '2027-01-02', shortCode: 'FOREIGN1', venueId: OTHER_VENUE });

        const response = await app().request(`${base()}/reservations?date=2026-12-26`);

        expect(response.status).toBe(200);
        const { data } = await response.json();
        expect(data.pendingByDate).toEqual([
            { date: '2027-01-02', count: 2 },
            { date: '2027-01-05', count: 1 }
        ]);
    });

    it('lists one service day with the no-show count and never the email or the account', async () => {
        // Arrange
        await seed({ shortCode: 'AAAA1111' });
        await seed({ userId: OTHER_GUEST, shortCode: 'BBBB2222', reservationTime: '20:00:00' });
        await seed({ status: S.NO_SHOW, reservationDate: '2026-12-01', shortCode: 'CCCC3333' });
        await seed({ status: S.NO_SHOW, reservationDate: '2026-11-20', shortCode: 'DDDD4444' });
        await seed({ reservationDate: '2027-01-02', shortCode: 'EEEE5555' });

        // Act
        const response = await app().request(`${base()}/reservations?date=2026-12-26`);
        const text = await response.text();
        const body = JSON.parse(text).data;

        // Assert
        expect(response.status).toBe(200);
        expect(body.date).toBe('2026-12-26');
        expect(body.pendingCount).toBe(2);
        expect(body.items.map((i: { shortCode: string }) => i.shortCode)).toEqual([
            'BBBB2222',
            'AAAA1111'
        ]);
        expect(
            body.items.find((i: { shortCode: string }) => i.shortCode === 'AAAA1111').noShowCount
        ).toBe(2);
        expect(
            body.items.find((i: { shortCode: string }) => i.shortCode === 'BBBB2222').noShowCount
        ).toBe(0);
        // AC-17: nothing that identifies the account crosses the wire.
        expect(text).not.toMatch(/email/i);
        expect(text).not.toContain(GUEST);
        expect(text).not.toContain('userId');
    });

    it('filters by status and requires a date', async () => {
        // Arrange
        await seed({ shortCode: 'AAAA1111' });
        await seed({ status: S.CONFIRMED, shortCode: 'BBBB2222' });

        // Act
        const filtered = await app().request(
            `${base()}/reservations?date=2026-12-26&status=CONFIRMED`
        );
        const missing = await app().request(`${base()}/reservations`);
        const badStatus = await app().request(`${base()}/reservations?date=2026-12-26&status=NOPE`);

        // Assert
        expect((await filtered.json()).data.items).toHaveLength(1);
        expect(missing.status).toBe(400);
        expect(badStatus.status).toBe(400);
    });

    it('AC-14: stays readable after a downgrade', async () => {
        // Arrange
        planKeys = BASE_PLAN;
        await seed();

        // Act
        const response = await app().request(`${base()}/reservations?date=2026-12-26`);

        // Assert
        expect(response.status).toBe(200);
        expect((await response.json()).data.items).toHaveLength(1);
    });

    it('answers 404 for a venue that is not the caller and 400 for a malformed id', async () => {
        // Arrange
        await seed();
        actorId = STRANGER;

        // Act
        const foreign = await app().request(`${base()}/reservations?date=2026-12-26`);
        const malformed = await app().request(
            '/api/v1/protected/venues/not-a-uuid/reservations?date=2026-12-26'
        );

        // Assert
        expect(foreign.status).toBe(404);
        expect(malformed.status).toBe(400);
    });
});

describe('transitions', () => {
    it('AC-6: accept confirms and tells the guest; accepting again is INVALID_TRANSITION', async () => {
        // Arrange
        const row = await seed();

        // Act
        const first = await app().request(`${base()}/reservations/${row.id}/accept`, json({}));
        const second = await app().request(`${base()}/reservations/${row.id}/accept`, json({}));

        // Assert
        expect(first.status).toBe(200);
        expect((await first.json()).data.reservation).toMatchObject({
            id: row.id,
            status: S.CONFIRMED
        });
        expect(mocks.accepted).toHaveBeenCalledTimes(1);
        expect(second.status).toBe(409);
        const error = (await second.json()).error;
        expect(error.code).toBe('INVALID_TRANSITION');
        expect(error.details).toEqual({ reason: 'INVALID_TRANSITION' });
        expect(error.reason).toBe('INVALID_TRANSITION');
        expect(mocks.accepted).toHaveBeenCalledTimes(1);
    });

    it('reject stores the reason, releases the people and tells the guest', async () => {
        // Arrange
        const row = await seed({ partySize: 40 });

        // Act
        const response = await app().request(
            `${base()}/reservations/${row.id}/reject`,
            json({ note: 'Cerrado por evento privado' })
        );

        // Assert
        expect(response.status).toBe(200);
        expect((await response.json()).data.reservation).toMatchObject({
            status: S.REJECTED,
            decisionNote: 'Cerrado por evento privado'
        });
        expect(mocks.rejected).toHaveBeenCalledTimes(1);
        expect(
            await world.reservations.sumHeldPeople({
                venueId: VENUE,
                reservationDate: '2026-12-26'
            })
        ).toBe(0);
    });

    it('cancel by the venue works from CONFIRMED and tells the guest', async () => {
        // Arrange
        const row = await seed({ status: S.CONFIRMED });

        // Act
        const response = await app().request(
            `${base()}/reservations/${row.id}/cancel`,
            json({ note: 'Corte de luz' })
        );

        // Assert
        expect(response.status).toBe(200);
        expect((await response.json()).data.reservation.status).toBe(S.CANCELLED_BY_VENUE);
        expect(mocks.cancelledByVenue).toHaveBeenCalledTimes(1);
    });

    it('check-in and no-show move only a CONFIRMED row, send no email and count the no-show', async () => {
        // Arrange
        // The reservation day is today (Argentina time): attendance can be marked.
        const arrived = await seed({
            status: S.CONFIRMED,
            shortCode: 'AAAA1111',
            reservationDate: '2026-12-19'
        });
        const absent = await seed({ status: S.CONFIRMED, shortCode: 'BBBB2222' });
        const pending = await seed({ shortCode: 'CCCC3333' });

        // Act
        const checkIn = await app().request(
            `${base()}/reservations/${arrived.id}/check-in`,
            json({})
        );
        const noShow = await app().request(`${base()}/reservations/${absent.id}/no-show`, json({}));
        const refused = await app().request(
            `${base()}/reservations/${pending.id}/no-show`,
            json({})
        );

        // Assert
        expect((await checkIn.json()).data.reservation.status).toBe(S.CHECKED_IN);
        const marked = (await noShow.json()).data.reservation;
        expect(marked.status).toBe(S.NO_SHOW);
        // Its own absence is not an "earlier" one.
        expect(marked.noShowCount).toBe(0);
        expect(refused.status).toBe(409);
        expect((await refused.json()).error.details.reason).toBe('INVALID_TRANSITION');
        expect(mocks.accepted).not.toHaveBeenCalled();
        expect(mocks.rejected).not.toHaveBeenCalled();
        expect(mocks.cancelledByVenue).not.toHaveBeenCalled();
    });

    it('refuses check-in before the reservation day with 409 TOO_EARLY_TO_MARK (HOS-3194)', async () => {
        // Arrange: the reservation is for 2026-12-26 and today is 2026-12-19.
        const future = await seed({ status: S.CONFIRMED, shortCode: 'FFFF6666' });

        // Act
        const response = await app().request(
            `${base()}/reservations/${future.id}/check-in`,
            json({})
        );
        const body = await response.json();

        // Assert
        expect(response.status).toBe(409);
        expect(body.error.code).toBe('TOO_EARLY_TO_MARK');
        expect(body.error.details.reason).toBe('TOO_EARLY_TO_MARK');
    });

    it('AC-9: a venue that is not the caller cannot accept, reject, cancel, check in or mark', async () => {
        // Arrange
        const row = await seed({ status: S.CONFIRMED });
        actorId = STRANGER;

        // Act
        const statuses = await Promise.all(
            ['accept', 'reject', 'cancel', 'check-in', 'no-show'].map(
                async (action) =>
                    (await app().request(`${base()}/reservations/${row.id}/${action}`, json({})))
                        .status
            )
        );

        // Assert
        expect(statuses).toEqual([404, 404, 404, 404, 404]);
        expect(world.reservations.rows.get(row.id)?.status).toBe(S.CONFIRMED);
        expect(mocks.accepted).not.toHaveBeenCalled();
    });

    it('answers 404 for a reservation that belongs to another venue or does not exist', async () => {
        // Arrange
        const other = await seed({ venueId: OTHER_VENUE });

        // Act
        const wrongVenue = await app().request(
            `${base()}/reservations/${other.id}/accept`,
            json({})
        );
        const missing = await app().request(
            `${base()}/reservations/99999999-9999-4999-8999-999999999999/accept`,
            json({})
        );

        // Assert
        expect(wrongVenue.status).toBe(404);
        expect(missing.status).toBe(404);
        expect(world.reservations.rows.get(other.id)?.status).toBe(S.REQUESTED);
    });

    it('answers 400 for a malformed reservation id before any 404', async () => {
        // Act
        const response = await app().request(`${base()}/reservations/nope/accept`, json({}));

        // Assert
        expect(response.status).toBe(400);
    });

    it('rejects an injected key in the note body', async () => {
        // Arrange
        const row = await seed();

        // Act
        const response = await app().request(
            `${base()}/reservations/${row.id}/reject`,
            json({ note: 'x', status: 'CONFIRMED' })
        );

        // Assert
        expect(response.status).toBe(400);
        expect(world.reservations.rows.get(row.id)?.status).toBe(S.REQUESTED);
    });

    it('AC-14: after a downgrade the owner still accepts, cancels and marks what exists', async () => {
        // Arrange
        planKeys = BASE_PLAN;
        const pending = await seed({ shortCode: 'AAAA1111' });
        const confirmed = await seed({ status: S.CONFIRMED, shortCode: 'BBBB2222' });
        const absent = await seed({ status: S.CONFIRMED, shortCode: 'CCCC3333' });

        // Act
        const accept = await app().request(`${base()}/reservations/${pending.id}/accept`, json({}));
        const cancel = await app().request(
            `${base()}/reservations/${confirmed.id}/cancel`,
            json({})
        );
        const noShow = await app().request(`${base()}/reservations/${absent.id}/no-show`, json({}));

        // Assert
        expect([accept.status, cancel.status, noShow.status]).toEqual([200, 200, 200]);
    });

    it('answers 401 without a session', async () => {
        // Arrange
        actorId = GUEST_ACTOR_ID;
        const row = await seed();

        // Act
        const response = await app().request(`${base()}/reservations/${row.id}/accept`, json({}));

        // Assert
        expect(response.status).toBe(401);
    });
});
