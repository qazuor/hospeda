/**
 * HOS-2277: named group reservations, the API side.
 *
 * The guest request carrying a group or a birthday, the public invite read, the
 * join, the member's own list, leaving and closing the link. They run the real
 * `VenueReservationService`, `VenueGroupService` and `VenueBirthdayBenefitService`
 * over in-memory models; only the emails and the listing-access ports are replaced.
 *
 * Pinned here: the ENTITLEMENT MATRIX of the guest-facing entry points (a request
 * for a group or a birthday on an owner without the key is the same 409
 * `RESERVATIONS_DISABLED` a paused venue answers), a join WITH A LAPSED PLAN still
 * works (AC-14), one uniform 404 for everything that is not joinable, the error
 * contract order (401, 403, 400, 404, 409) and that no member id, email or name of
 * another member crosses the wire.
 */
import {
    EntitlementKeyEnum,
    VenueReservationMemberStatusEnum as M,
    RoleEnum,
    VenueReservationStatusEnum as S,
    ServiceErrorCode
} from '@repo/schemas';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    VENUE_GROUP_JOIN_MAX,
    VENUE_GROUP_JOIN_WINDOW_MS
} from '../../../src/middlewares/venue-reservation-rate-limits';
import type { AppBindings } from '../../../src/types';
import {
    effectiveSetOf,
    GUEST,
    NOW_ISO,
    OTHER_GUEST,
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

const {
    protectedMyVenueGroupMembershipRoutes,
    protectedMyVenueReservationRoutes,
    protectedVenueGroupInviteRoutes,
    protectedVenueReservationRoutes,
    publicVenueGroupInviteRoutes
} = await import('../../../src/routes/venue-reservation/index');
const { createErrorHandler } = await import('../../../src/middlewares/response');

const GUEST_ACTOR_ID = '00000000-0000-4000-8000-000000000000';
const TOKEN = 'a'.repeat(32);
const ORGANIZER = GUEST;
const JOINER = OTHER_GUEST;
const NOTHING = '99999999-9999-4999-8999-999999999999';

let actorId = JOINER;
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
                      name: actorId === ORGANIZER ? 'Sofi' : 'Lucía'
                  } as never)
        );
        return next();
    });
    result.route('/api/v1/protected/venue-reservations', protectedVenueReservationRoutes);
    result.route('/api/v1/protected/me/venue-reservations', protectedMyVenueReservationRoutes);
    result.route('/api/v1/protected/venue-group-invites', protectedVenueGroupInviteRoutes);
    result.route(
        '/api/v1/protected/me/venue-group-memberships',
        protectedMyVenueGroupMembershipRoutes
    );
    result.route('/api/v1/public/venue-group-invites', publicVenueGroupInviteRoutes);
    return result;
}

const REQUEST_URL = '/api/v1/protected/venue-reservations';
const MINE_URL = '/api/v1/protected/me/venue-reservations';
const JOIN_URL = (token = TOKEN) => `/api/v1/protected/venue-group-invites/${token}/join`;
const INVITE_URL = (token = TOKEN) => `/api/v1/public/venue-group-invites/${token}`;
const MEMBERSHIPS_URL = '/api/v1/protected/me/venue-group-memberships';

const post = (url: string, body: unknown = {}) =>
    app().request(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body)
    });

/** A CONFIRMED group of 6 owned by the organizer, link open. */
async function seedGroup(over: Record<string, unknown> = {}) {
    return world.reservations.create({
        venueId: VENUE,
        userId: ORGANIZER,
        kind: 'TABLE',
        reservationDate: '2026-12-26',
        reservationTime: '21:00:00',
        partySize: 6,
        status: S.CONFIRMED,
        contactName: 'Sofi',
        contactPhone: '+5493442123456',
        note: null,
        shortCode: 'GROUP001',
        requestedAt: new Date(NOW_ISO),
        expiresAt: new Date('2026-12-20T15:00:00.000Z'),
        groupName: 'Despedida de Sofi',
        groupInviteToken: TOKEN,
        ...over
    } as never);
}

/** Stores one CONFIRMED member of a reservation straight in the fake table. */
async function seedMember(reservationId: string, userId: string, displayName = 'Alguien') {
    return world.members.create({
        reservationId,
        userId,
        displayName,
        status: M.CONFIRMED,
        joinedAt: new Date(NOW_ISO)
    } as never);
}

/** Stores the venue's benefit straight in the fake table. */
function seedBenefit(over: Record<string, unknown> = {}) {
    world.benefits.rows.set(VENUE, {
        id: '88888888-8888-4888-8888-888888888888',
        venueId: VENUE,
        isActive: true,
        titleI18n: { es: 'Postre gratis', en: 'Free dessert', pt: 'Sobremesa gratis' },
        descriptionI18n: { es: 'Para el cumpleañero', en: 'For you', pt: 'Para voce' },
        minPartySize: null,
        requiresId: false,
        validWeekdays: null,
        deletedAt: null,
        ...over
    } as never);
}

const GROUP_PLAN = [
    EntitlementKeyEnum.VENUE_RESERVATIONS,
    EntitlementKeyEnum.VENUE_GROUP_RESERVATIONS
];

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(NOW_ISO));
    vi.clearAllMocks();
    resetWorld();
    setCapacity(40, true, VENUE, true);
    actorId = JOINER;
    emailVerified = true;
    ownerKeys = GROUP_PLAN;
    mocks.effectiveSet.mockImplementation(async ({ userId, vertical }) =>
        effectiveSetOf({ userId, vertical, keys: userId === OWNER ? ownerKeys : [] })
    );
});

afterEach(() => {
    vi.useRealTimers();
});

describe('POST /protected/venue-reservations carrying a group or a birthday', () => {
    it('creates a REQUESTED group reservation with no invite link yet', async () => {
        // Arrange
        actorId = ORGANIZER;

        // Act
        const response = await post(
            REQUEST_URL,
            requestBody({ partySize: 6, groupName: 'Despedida de Sofi' })
        );
        const body = (await response.json()).data.reservation;

        // Assert
        expect(response.status).toBe(201);
        expect(body.status).toBe(S.REQUESTED);
        expect(body.group).toMatchObject({ name: 'Despedida de Sofi', members: [] });
        expect(body.group.inviteToken ?? null).toBeNull();
        expect([...world.reservations.rows.values()][0]?.groupInviteToken ?? null).toBeNull();
    });

    it.each([
        ['a group', { groupName: 'Despedida de Sofi', partySize: 6 }],
        ['a birthday', { isBirthday: true }],
        [
            'a group and a birthday',
            { groupName: 'Despedida de Sofi', partySize: 6, isBirthday: true }
        ]
    ])('ENTITLEMENT MATRIX: %s without venue_group_reservations is 409 RESERVATIONS_DISABLED and creates nothing', async (_name, over) => {
        // Arrange
        actorId = ORGANIZER;
        ownerKeys = [EntitlementKeyEnum.VENUE_RESERVATIONS];
        seedBenefit();

        // Act
        const response = await post(REQUEST_URL, requestBody(over));
        const error = (await response.json()).error;

        // Assert
        expect(response.status).toBe(409);
        expect(error.code).toBe(ServiceErrorCode.ALREADY_EXISTS);
        expect(error.details).toEqual({ reason: 'RESERVATIONS_DISABLED' });
        expect(world.reservations.rows.size).toBe(0);
        expect(mocks.requested).not.toHaveBeenCalled();
    });

    it('ENTITLEMENT MATRIX: an unreadable effective set refuses a group (fail closed)', async () => {
        // Arrange
        actorId = ORGANIZER;
        mocks.effectiveSet.mockRejectedValue(new Error('db down'));

        // Act
        const response = await post(
            REQUEST_URL,
            requestBody({ groupName: 'Despedida de Sofi', partySize: 6 })
        );

        // Assert
        expect(response.status).toBe(409);
        expect(world.reservations.rows.size).toBe(0);
    });

    it('never asks for the group key on an ordinary request', async () => {
        // Arrange
        actorId = ORGANIZER;
        ownerKeys = [EntitlementKeyEnum.VENUE_RESERVATIONS];

        // Act
        const response = await post(REQUEST_URL, requestBody());

        // Assert
        expect(response.status).toBe(201);
        expect((await response.json()).data.reservation.group).toBeNull();
    });

    it('is 400 GROUPS_NOT_ALLOWED when the venue does not accept groups', async () => {
        // Arrange
        actorId = ORGANIZER;
        setCapacity(40, true, VENUE, false);

        // Act
        const response = await post(
            REQUEST_URL,
            requestBody({ groupName: 'Despedida de Sofi', partySize: 6 })
        );

        // Assert
        expect(response.status).toBe(400);
        const error = (await response.json()).error;
        expect(error.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        expect(error.details).toEqual({ reason: 'GROUPS_NOT_ALLOWED' });
    });

    it.each([
        ['a group of one person', { groupName: 'Despedida de Sofi', partySize: 1 }],
        ['a group name that is too short', { groupName: 'ab', partySize: 6 }],
        ['a group name with a link', { groupName: 'https://spam.example', partySize: 6 }]
    ])('is 400 for %s', async (_name, over) => {
        // Arrange
        actorId = ORGANIZER;

        // Act
        const response = await post(REQUEST_URL, requestBody(over));

        // Assert
        expect(response.status).toBe(400);
        expect(world.reservations.rows.size).toBe(0);
    });

    it('snapshots the benefit at request time and flags the birthday', async () => {
        // Arrange
        actorId = ORGANIZER;
        seedBenefit();

        // Act
        const response = await post(REQUEST_URL, requestBody({ isBirthday: true }));
        const body = (await response.json()).data.reservation;
        seedBenefit({ titleI18n: { es: 'Cambiado', en: 'Changed', pt: 'Mudado' } });
        const stored = [...world.reservations.rows.values()][0];

        // Assert
        expect(response.status).toBe(201);
        expect(body.isBirthday).toBe(true);
        expect(JSON.stringify(stored?.birthdayBenefitSnapshot)).toContain('Postre gratis');
        expect(JSON.stringify(stored?.birthdayBenefitSnapshot)).not.toContain('Cambiado');
    });

    it('is 409 BIRTHDAY_NOT_AVAILABLE when the venue has no active benefit', async () => {
        // Arrange
        actorId = ORGANIZER;

        // Act
        const response = await post(REQUEST_URL, requestBody({ isBirthday: true }));

        // Assert
        expect(response.status).toBe(409);
        expect((await response.json()).error.details.reason).toBe('BIRTHDAY_NOT_AVAILABLE');
    });

    it('is 409 BIRTHDAY_MIN_PARTY below the benefit minimum', async () => {
        // Arrange
        actorId = ORGANIZER;
        seedBenefit({ minPartySize: 4 });

        // Act
        const response = await post(REQUEST_URL, requestBody({ isBirthday: true, partySize: 2 }));

        // Assert
        expect(response.status).toBe(409);
        expect((await response.json()).error.details.reason).toBe('BIRTHDAY_MIN_PARTY');
    });
});

describe('GET /public/venue-group-invites/:token', () => {
    it('answers the group, venue, night and fullness, short-cached, with no session', async () => {
        // Arrange
        actorId = GUEST_ACTOR_ID;
        const group = await seedGroup();
        await seedMember(group.id, JOINER, 'Nombre Privado');

        // Act
        const response = await app().request(INVITE_URL());
        const text = await response.text();
        const body = JSON.parse(text).data;

        // Assert
        expect(response.status).toBe(200);
        expect(body).toEqual({
            groupName: 'Despedida de Sofi',
            venueName: 'Parrilla Don José',
            date: '2026-12-26',
            time: '21:00',
            full: false
        });
        expect(response.headers.get('Cache-Control')).toBe('public, max-age=15');
        expect(text).not.toContain('Nombre Privado');
        expect(text).not.toContain(ORGANIZER);
        expect(text).not.toContain('5493442123456');
    });

    it('says full once every seat is taken, without a count', async () => {
        // Arrange
        const group = await seedGroup({ partySize: 3 });
        await seedMember(group.id, JOINER);
        await seedMember(group.id, STRANGER_MEMBER);

        // Act
        const response = await app().request(INVITE_URL());
        const body = (await response.json()).data;

        // Assert
        expect(body.full).toBe(true);
        expect(Object.keys(body).sort()).toEqual([
            'date',
            'full',
            'groupName',
            'time',
            'venueName'
        ]);
    });

    it('reads fine after a plan downgrade (AC-14): the plan is never consulted', async () => {
        // Arrange
        ownerKeys = [];
        await seedGroup();

        // Act
        const response = await app().request(INVITE_URL());

        // Assert
        expect(response.status).toBe(200);
    });

    it('answers 410 GROUP_CLOSED for a link the organizer closed (HOS-3194)', async () => {
        // Arrange
        await seedGroup({
            groupInviteToken: 'b'.repeat(32),
            groupInviteClosedAt: new Date(NOW_ISO)
        });

        // Act
        const response = await app().request(INVITE_URL('b'.repeat(32)));
        const body = await response.json();

        // Assert
        expect(response.status).toBe(410);
        expect(body.error.code).toBe(ServiceErrorCode.GONE);
        expect(body.error.reason).toBe('GROUP_CLOSED');
    });

    it('answers ONE identical 404 for unknown, malformed, unconfirmed and past invites', async () => {
        // Arrange
        await seedGroup({
            groupInviteToken: 'c'.repeat(32),
            status: S.REQUESTED,
            shortCode: 'GROUP002'
        });
        await seedGroup({
            groupInviteToken: 'd'.repeat(32),
            reservationDate: '2026-12-01',
            shortCode: 'GROUP003'
        });
        const tokens = ['e'.repeat(32), 'not-a-token', 'c'.repeat(32), 'd'.repeat(32)];

        // Act
        const answers = await Promise.all(
            tokens.map(async (token) => {
                const response = await app().request(INVITE_URL(token));
                return { status: response.status, body: await response.text() };
            })
        );

        // Assert
        expect(new Set(answers.map((a) => a.status))).toEqual(new Set([404]));
        expect(new Set(answers.map((a) => a.body)).size).toBe(1);
        expect(JSON.parse(answers[0]?.body ?? '{}').error.code).toBe(ServiceErrorCode.NOT_FOUND);
    });
});

describe('POST /protected/venue-group-invites/:token/join', () => {
    it('joins, answers 201 with the membership and tells organizer and member', async () => {
        // Arrange
        const group = await seedGroup();

        // Act
        const response = await post(JOIN_URL());
        const text = await response.text();
        const body = JSON.parse(text).data.membership;

        // Assert
        expect(response.status).toBe(201);
        expect(body).toMatchObject({
            groupName: 'Despedida de Sofi',
            venueName: 'Parrilla Don José',
            venueSlug: 'parrilla-don-jose',
            date: '2026-12-26',
            time: '21:00',
            status: M.CONFIRMED
        });
        expect([...world.members.rows.values()]).toHaveLength(1);
        expect(mocks.groupJoined).toHaveBeenCalledTimes(1);
        expect(mocks.groupJoined).toHaveBeenCalledWith(
            expect.objectContaining({
                memberId: JOINER,
                result: expect.objectContaining({ organizerId: ORGANIZER, memberName: 'Lucía' })
            })
        );
        // AC-11: nothing of the organizer or the reservation leaves with the membership.
        expect(text).not.toContain(ORGANIZER);
        expect(text).not.toContain(group.id);
        expect(text).not.toContain('5493442123456');
    });

    it('AC-14: a group whose owner plan lapsed still accepts members', async () => {
        // Arrange
        ownerKeys = [];
        await seedGroup();

        // Act
        const response = await post(JOIN_URL());

        // Assert
        expect(response.status).toBe(201);
        expect(world.members.rows.size).toBe(1);
    });

    it('is 401 without a session and 403 EMAIL_NOT_VERIFIED with an unverified email', async () => {
        // Arrange
        await seedGroup();
        actorId = GUEST_ACTOR_ID;
        const anonymous = await post(JOIN_URL());
        actorId = JOINER;
        emailVerified = false;

        // Act
        const unverified = await post(JOIN_URL());

        // Assert
        expect(anonymous.status).toBe(401);
        expect(unverified.status).toBe(403);
        expect((await unverified.json()).error.code).toBe(ServiceErrorCode.EMAIL_NOT_VERIFIED);
        expect(world.members.rows.size).toBe(0);
        expect(mocks.groupJoined).not.toHaveBeenCalled();
    });

    it('is 404, never 400, for an unknown or malformed token', async () => {
        // Arrange
        await seedGroup();

        // Act
        const unknown = await post(JOIN_URL('f'.repeat(32)));
        const malformed = await post(JOIN_URL('x'));

        // Assert
        expect(unknown.status).toBe(404);
        expect(malformed.status).toBe(404);
        expect(await unknown.text()).toBe(await malformed.text());
    });

    it('is 404 once the organizer closed the link, and for an unconfirmed group', async () => {
        // Arrange
        await seedGroup({ groupInviteClosedAt: new Date(NOW_ISO) });
        await seedGroup({
            groupInviteToken: 'c'.repeat(32),
            status: S.REQUESTED,
            shortCode: 'GROUP002'
        });

        // Act
        const closed = await post(JOIN_URL());
        const unconfirmed = await post(JOIN_URL('c'.repeat(32)));

        // Assert
        expect(closed.status).toBe(404);
        expect(unconfirmed.status).toBe(404);
        expect(world.members.rows.size).toBe(0);
    });

    it('is 409 GROUP_FULL when every seat is taken (the organizer counts inside the party)', async () => {
        // Arrange
        const group = await seedGroup({ partySize: 2 });
        await seedMember(group.id, STRANGER_MEMBER);

        // Act
        const response = await post(JOIN_URL());

        // Assert
        expect(response.status).toBe(409);
        const error = (await response.json()).error;
        expect(error.code).toBe(ServiceErrorCode.ALREADY_EXISTS);
        expect(error.details).toEqual({ reason: 'GROUP_FULL' });
    });

    it('is 409 ALREADY_MEMBER for a repeated join and for the organizer', async () => {
        // Arrange
        await seedGroup();
        await post(JOIN_URL());
        const again = await post(JOIN_URL());
        actorId = ORGANIZER;

        // Act
        const organizer = await post(JOIN_URL());

        // Assert
        expect(again.status).toBe(409);
        expect((await again.json()).error.details).toEqual({ reason: 'ALREADY_MEMBER' });
        expect(organizer.status).toBe(409);
        expect((await organizer.json()).error.details).toEqual({ reason: 'ALREADY_MEMBER' });
        expect(world.members.rows.size).toBe(1);
        expect(mocks.groupJoined).toHaveBeenCalledTimes(1);
    });

    it('keeps the budget at ten joins per hour per account', () => {
        // Assert
        expect(VENUE_GROUP_JOIN_MAX).toBe(10);
        expect(VENUE_GROUP_JOIN_WINDOW_MS).toBe(3_600_000);
    });
});

describe('GET /protected/me/venue-group-memberships', () => {
    it('lists only the caller own memberships with the group, venue and night', async () => {
        // Arrange
        const group = await seedGroup();
        const mine = await seedMember(group.id, JOINER, 'Lucía');
        await seedMember(group.id, STRANGER_MEMBER, 'Otra Persona');

        // Act
        const response = await app().request(MEMBERSHIPS_URL);
        const text = await response.text();
        const items = JSON.parse(text).data.items;

        // Assert
        expect(response.status).toBe(200);
        expect(items).toEqual([
            {
                id: mine.id,
                groupName: 'Despedida de Sofi',
                venueName: 'Parrilla Don José',
                venueSlug: 'parrilla-don-jose',
                date: '2026-12-26',
                time: '21:00',
                status: M.CONFIRMED
            }
        ]);
        expect(text).not.toContain('Otra Persona');
        expect(text).not.toContain(ORGANIZER);
    });

    it('is 401 without a session and 403 with an unverified email', async () => {
        // Arrange
        actorId = GUEST_ACTOR_ID;
        const anonymous = await app().request(MEMBERSHIPS_URL);
        actorId = JOINER;
        emailVerified = false;

        // Act
        const unverified = await app().request(MEMBERSHIPS_URL);

        // Assert
        expect(anonymous.status).toBe(401);
        expect(unverified.status).toBe(403);
    });
});

describe('POST /protected/me/venue-group-memberships/:id/leave', () => {
    it('leaves a group up to two hours before and frees the seat', async () => {
        // Arrange
        const group = await seedGroup();
        const mine = await seedMember(group.id, JOINER);

        // Act
        const response = await post(`${MEMBERSHIPS_URL}/${mine.id}/leave`);

        // Assert
        expect(response.status).toBe(200);
        expect((await response.json()).data.membership.status).toBe(M.LEFT);
        expect(world.members.rows.get(mine.id)?.status).toBe(M.LEFT);
    });

    it('works with a lapsed owner plan (AC-14)', async () => {
        // Arrange
        ownerKeys = [];
        const group = await seedGroup();
        const mine = await seedMember(group.id, JOINER);

        // Act
        const response = await post(`${MEMBERSHIPS_URL}/${mine.id}/leave`);

        // Assert
        expect(response.status).toBe(200);
    });

    it('is 409 TOO_LATE_TO_CANCEL inside the last two hours and changes nothing', async () => {
        // Arrange: noon in Buenos Aires now, arrival at 13:30 the same day.
        const group = await seedGroup({
            reservationDate: '2026-12-19',
            reservationTime: '13:30:00'
        });
        const mine = await seedMember(group.id, JOINER);

        // Act
        const response = await post(`${MEMBERSHIPS_URL}/${mine.id}/leave`);

        // Assert
        expect(response.status).toBe(409);
        expect((await response.json()).error.details).toEqual({ reason: 'TOO_LATE_TO_CANCEL' });
        expect(world.members.rows.get(mine.id)?.status).toBe(M.CONFIRMED);
    });

    it('is 404 for a membership of somebody else, one that does not exist and a bad id is 400', async () => {
        // Arrange
        const group = await seedGroup();
        const theirs = await seedMember(group.id, STRANGER_MEMBER);

        // Act
        const foreign = await post(`${MEMBERSHIPS_URL}/${theirs.id}/leave`);
        const missing = await post(`${MEMBERSHIPS_URL}/${NOTHING}/leave`);
        const malformed = await post(`${MEMBERSHIPS_URL}/nope/leave`);

        // Assert
        expect(foreign.status).toBe(404);
        expect(missing.status).toBe(404);
        expect(malformed.status).toBe(400);
        expect(world.members.rows.get(theirs.id)?.status).toBe(M.CONFIRMED);
    });

    it('is 401 without a session', async () => {
        // Arrange
        actorId = GUEST_ACTOR_ID;

        // Act
        const response = await post(`${MEMBERSHIPS_URL}/${NOTHING}/leave`);

        // Assert
        expect(response.status).toBe(401);
    });
});

describe('POST /protected/me/venue-reservations/:id/group-link/close', () => {
    it('closes the link: nobody else can join and members already in stay', async () => {
        // Arrange
        actorId = ORGANIZER;
        const group = await seedGroup();
        const member = await seedMember(group.id, STRANGER_MEMBER);

        // Act
        const response = await post(`${MINE_URL}/${group.id}/group-link/close`);
        actorId = JOINER;
        const join = await post(JOIN_URL());
        const invite = await app().request(INVITE_URL());

        // Assert
        expect(response.status).toBe(200);
        const body = (await response.json()).data;
        expect(body.reservationId).toBe(group.id);
        expect(Number.isNaN(Date.parse(body.closedAt))).toBe(false);
        expect(join.status).toBe(404);
        expect(invite.status).toBe(410);
        expect(world.members.rows.get(member.id)?.status).toBe(M.CONFIRMED);
    });

    it('is 404 for a reservation of somebody else, an ordinary one and a group with no link yet', async () => {
        // Arrange
        const theirs = await seedGroup();
        actorId = ORGANIZER;
        const ordinary = await seedGroup({
            groupName: null,
            groupInviteToken: null,
            shortCode: 'ORDINARY'
        });
        const noLink = await seedGroup({
            status: S.REQUESTED,
            groupInviteToken: null,
            shortCode: 'NOLINK01'
        });
        actorId = JOINER;

        // Act
        const foreign = await post(`${MINE_URL}/${theirs.id}/group-link/close`);
        actorId = ORGANIZER;
        const notGroup = await post(`${MINE_URL}/${ordinary.id}/group-link/close`);
        const unconfirmed = await post(`${MINE_URL}/${noLink.id}/group-link/close`);

        // Assert
        expect(foreign.status).toBe(404);
        expect(notGroup.status).toBe(404);
        expect(unconfirmed.status).toBe(404);
    });

    it('is 401 without a session and 400 for a bad id', async () => {
        // Arrange
        actorId = GUEST_ACTOR_ID;
        const anonymous = await post(`${MINE_URL}/${NOTHING}/group-link/close`);
        actorId = ORGANIZER;

        // Act
        const malformed = await post(`${MINE_URL}/nope/group-link/close`);

        // Assert
        expect(anonymous.status).toBe(401);
        expect(malformed.status).toBe(400);
    });
});

describe('POST /protected/me/venue-reservations/:id/cancel on a group', () => {
    it('releases every member and tells them the organizer cancelled', async () => {
        // Arrange
        actorId = ORGANIZER;
        const group = await seedGroup();
        const first = await seedMember(group.id, JOINER, 'Lucía');
        const second = await seedMember(group.id, STRANGER_MEMBER, 'Marta');

        // Act
        const response = await post(`${MINE_URL}/${group.id}/cancel`);

        // Assert
        expect(response.status).toBe(200);
        expect(world.members.rows.get(first.id)?.status).toBe(M.CANCELLED_BY_ORGANIZER);
        expect(world.members.rows.get(second.id)?.status).toBe(M.CANCELLED_BY_ORGANIZER);
        expect(mocks.groupCancelled).toHaveBeenCalledTimes(1);
        const call = mocks.groupCancelled.mock.calls[0] as unknown as [
            { cancelledBy: string; data: { affectedMembers: Array<{ userId: string }> } }
        ];
        expect(call[0].cancelledBy).toBe('ORGANIZER');
        expect(call[0].data.affectedMembers.map((m) => m.userId).sort()).toEqual(
            [JOINER, STRANGER_MEMBER].sort()
        );
    });
});

/** A third account that is a member in several tests. */
const STRANGER_MEMBER = '77777777-7777-4777-8777-777777777777';
