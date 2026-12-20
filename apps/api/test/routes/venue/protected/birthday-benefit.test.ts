/**
 * HOS-2278 and HOS-2277, the venue owner's side.
 *
 * `GET|PUT|DELETE /venues/:id/birthday-benefit`, the `allowsGroups` switch of
 * `PUT /venues/:id/reservation-settings`, and what the day panel and the venue's
 * cancellation do with groups. Real `VenueReservationService` and
 * `VenueBirthdayBenefitService` over in-memory models; only the listing-access
 * ports and the emails are replaced.
 *
 * The ENTITLEMENT MATRIX of the owner-facing entry points: a benefit write (PUT and
 * DELETE) and `allowsGroups: true` without `venue_group_reservations` are 403
 * `ENTITLEMENT_REQUIRED`, while reading what was configured never needs the key
 * (a downgraded owner keeps seeing it). The panel never carries a member id, name
 * or email, nor the invite token.
 */
import {
    EntitlementKeyEnum,
    VenueReservationMemberStatusEnum as M,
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
    groupCancelled: vi.fn(async () => undefined),
    cancelledByVenue: vi.fn(async () => undefined)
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
    notifyReservationAccepted: vi.fn(async () => undefined),
    notifyReservationRejected: vi.fn(async () => undefined),
    notifyReservationExpired: vi.fn(async () => undefined),
    notifyReservationCancelledByVenue: mocks.cancelledByVenue,
    notifyReservationCancelledByGuest: vi.fn(async () => undefined),
    notifyGroupCancelled: mocks.groupCancelled,
    notifyGroupJoined: vi.fn(async () => undefined)
}));

const { protectedVenueRoutes } = await import('../../../../src/routes/venue/protected/index');
const { createErrorHandler } = await import('../../../../src/middlewares/response');

const GUEST_ACTOR_ID = '00000000-0000-4000-8000-000000000000';
const MEMBER_A = '77777777-7777-4777-8777-777777777777';
let actorId = OWNER;
let emailVerified = true;
let planKeys: string[] = [];

const BASE_PLAN = [EntitlementKeyEnum.EDIT_VENUE_INFO];
const RESERVATIONS_PLAN = [...BASE_PLAN, EntitlementKeyEnum.VENUE_RESERVATIONS];
const GROUP_PLAN = [...RESERVATIONS_PLAN, EntitlementKeyEnum.VENUE_GROUP_RESERVATIONS];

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
                      emailVerified
                  } as never)
        );
        return next();
    });
    result.route('/api/v1/protected/venues', protectedVenueRoutes);
    return result;
}

const base = (venueId = VENUE) => `/api/v1/protected/venues/${venueId}`;
const BENEFIT_URL = (venueId = VENUE) => `${base(venueId)}/birthday-benefit`;
const send = (method: string, url: string, body?: unknown) =>
    app().request(url, {
        method,
        headers: { 'content-type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });

const benefitBody = (over: Record<string, unknown> = {}) => ({
    titleI18n: { es: 'Postre gratis', en: 'Free dessert', pt: 'Sobremesa gratis' },
    descriptionI18n: { es: 'Para el cumpleañero', en: 'For you', pt: 'Para voce' },
    minPartySize: 4,
    requiresId: true,
    validWeekdays: [4, 5, 6],
    isActive: true,
    ...over
});

/** Stores a reservation straight in the fake table. */
async function seed(over: Record<string, unknown> = {}) {
    return world.reservations.create({
        venueId: VENUE,
        userId: GUEST,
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
        groupInviteToken: 'a'.repeat(32),
        ...over
    } as never);
}

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(NOW_ISO));
    vi.clearAllMocks();
    resetWorld();
    setCapacity(40, true, VENUE, false);
    actorId = OWNER;
    emailVerified = true;
    planKeys = GROUP_PLAN;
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

describe('PUT /venues/:id/birthday-benefit', () => {
    it('stores the benefit and the owner reads it back', async () => {
        // Act
        const put = await send('PUT', BENEFIT_URL(), benefitBody());
        const get = await send('GET', BENEFIT_URL());

        // Assert
        expect(put.status).toBe(200);
        const benefit = (await put.json()).data.benefit;
        expect(benefit).toMatchObject({
            venueId: VENUE,
            isActive: true,
            minPartySize: 4,
            requiresId: true,
            validWeekdays: [4, 5, 6]
        });
        expect((await get.json()).data.benefit).toEqual(benefit);
        expect(world.benefits.rows.size).toBe(1);
    });

    it('ENTITLEMENT MATRIX: a plan without venue_group_reservations is 403 ENTITLEMENT_REQUIRED and stores nothing', async () => {
        // Arrange
        planKeys = RESERVATIONS_PLAN;

        // Act
        const response = await send('PUT', BENEFIT_URL(), benefitBody());

        // Assert
        expect(response.status).toBe(403);
        expect((await response.json()).error).toMatchObject({
            code: ServiceErrorCode.ENTITLEMENT_REQUIRED,
            details: { entitlementKey: EntitlementKeyEnum.VENUE_GROUP_RESERVATIONS }
        });
        expect(world.benefits.rows.size).toBe(0);
    });

    it('is 401 before anything else without a session, and 403 EMAIL_NOT_VERIFIED when unverified', async () => {
        // Arrange
        actorId = GUEST_ACTOR_ID;
        const anonymous = await send('PUT', BENEFIT_URL(), { nonsense: true });
        actorId = OWNER;
        emailVerified = false;

        // Act
        const unverified = await send('PUT', BENEFIT_URL(), benefitBody());

        // Assert
        expect(anonymous.status).toBe(401);
        expect(unverified.status).toBe(403);
        expect((await unverified.json()).error.code).toBe(ServiceErrorCode.EMAIL_NOT_VERIFIED);
        expect(world.benefits.rows.size).toBe(0);
    });

    it.each([
        [
            'a description over 300 characters',
            { descriptionI18n: { es: 'x'.repeat(301), en: '', pt: '' } }
        ],
        ['a missing Spanish title', { titleI18n: { es: '', en: 'x', pt: '' } }],
        ['a party minimum of one', { minPartySize: 1 }],
        ['a party minimum over fifty', { minPartySize: 51 }],
        ['a weekday out of range', { validWeekdays: [7] }],
        ['an injected key', { venueId: OTHER_GUEST }]
    ])('is 400 for %s', async (_name, over) => {
        // Act
        const response = await send('PUT', BENEFIT_URL(), benefitBody(over));

        // Assert
        expect(response.status).toBe(400);
        expect(world.benefits.rows.size).toBe(0);
    });

    it('is 404, never 403, for a venue that is not the caller and 400 for a malformed id', async () => {
        // Arrange
        actorId = STRANGER;

        // Act
        const foreign = await send('PUT', BENEFIT_URL(), benefitBody());
        const malformed = await send('PUT', BENEFIT_URL('nope'), benefitBody());

        // Assert
        expect(foreign.status).toBe(404);
        expect(malformed.status).toBe(400);
        expect(world.benefits.rows.size).toBe(0);
    });
});

describe('GET /venues/:id/birthday-benefit', () => {
    it('answers benefit null while the venue never configured one', async () => {
        // Act
        const response = await send('GET', BENEFIT_URL());

        // Assert
        expect(response.status).toBe(200);
        expect((await response.json()).data.benefit).toBeNull();
    });

    it('stays readable after a downgrade, but not writable', async () => {
        // Arrange
        await send('PUT', BENEFIT_URL(), benefitBody());
        planKeys = BASE_PLAN;

        // Act
        const get = await send('GET', BENEFIT_URL());
        const put = await send('PUT', BENEFIT_URL(), benefitBody({ minPartySize: 2 }));

        // Assert
        expect(get.status).toBe(200);
        expect((await get.json()).data.benefit).toMatchObject({ minPartySize: 4 });
        expect(put.status).toBe(403);
        expect(world.benefits.rows.get(VENUE)?.minPartySize).toBe(4);
    });

    it('is 401 without a session and 404 for a venue that is not the caller', async () => {
        // Arrange
        actorId = GUEST_ACTOR_ID;
        const anonymous = await send('GET', BENEFIT_URL());
        actorId = STRANGER;

        // Act
        const foreign = await send('GET', BENEFIT_URL());

        // Assert
        expect(anonymous.status).toBe(401);
        expect(foreign.status).toBe(404);
    });
});

describe('DELETE /venues/:id/birthday-benefit', () => {
    it('switches the benefit off and keeps the row', async () => {
        // Arrange
        await send('PUT', BENEFIT_URL(), benefitBody());

        // Act
        const response = await send('DELETE', BENEFIT_URL());

        // Assert
        expect(response.status).toBe(200);
        expect((await response.json()).data.benefit.isActive).toBe(false);
        expect(world.benefits.rows.get(VENUE)?.isActive).toBe(false);
    });

    it('ENTITLEMENT MATRIX: a plan without venue_group_reservations is 403 ENTITLEMENT_REQUIRED', async () => {
        // Arrange
        await send('PUT', BENEFIT_URL(), benefitBody());
        planKeys = RESERVATIONS_PLAN;

        // Act
        const response = await send('DELETE', BENEFIT_URL());

        // Assert
        expect(response.status).toBe(403);
        expect((await response.json()).error.code).toBe(ServiceErrorCode.ENTITLEMENT_REQUIRED);
        expect(world.benefits.rows.get(VENUE)?.isActive).toBe(true);
    });

    it('is 404 when the venue has no benefit, and for a venue that is not the caller', async () => {
        // Arrange
        const none = await send('DELETE', BENEFIT_URL());
        actorId = STRANGER;

        // Act
        const foreign = await send('DELETE', BENEFIT_URL());

        // Assert
        expect(none.status).toBe(404);
        expect(foreign.status).toBe(404);
    });

    it('is 401 without a session', async () => {
        // Arrange
        actorId = GUEST_ACTOR_ID;

        // Act
        const response = await send('DELETE', BENEFIT_URL());

        // Assert
        expect(response.status).toBe(401);
    });
});

describe('allowsGroups in the reservation settings', () => {
    it('turns groups on with the key, and GET returns it', async () => {
        // Act
        const put = await send('PUT', `${base()}/reservation-settings`, {
            totalCapacity: 40,
            allowsGroups: true
        });
        const get = await send('GET', `${base()}/reservation-settings`);

        // Assert
        expect(put.status).toBe(200);
        expect((await put.json()).data.settings.allowsGroups).toBe(true);
        expect((await get.json()).data.settings.allowsGroups).toBe(true);
    });

    it('ENTITLEMENT MATRIX: allowsGroups true without venue_group_reservations is 403 ENTITLEMENT_REQUIRED', async () => {
        // Arrange
        planKeys = RESERVATIONS_PLAN;

        // Act
        const response = await send('PUT', `${base()}/reservation-settings`, {
            totalCapacity: 40,
            allowsGroups: true
        });

        // Assert
        expect(response.status).toBe(403);
        expect((await response.json()).error).toMatchObject({
            code: ServiceErrorCode.ENTITLEMENT_REQUIRED,
            details: { entitlementKey: EntitlementKeyEnum.VENUE_GROUP_RESERVATIONS }
        });
        expect(world.settings.get(VENUE)?.allowsGroups).toBe(false);
    });

    it('turning groups OFF is always allowed, and a plain capacity write never asks for the group key', async () => {
        // Arrange
        setCapacity(40, true, VENUE, true);
        planKeys = RESERVATIONS_PLAN;

        // Act
        const plain = await send('PUT', `${base()}/reservation-settings`, { totalCapacity: 30 });
        const off = await send('PUT', `${base()}/reservation-settings`, {
            totalCapacity: 30,
            allowsGroups: false
        });

        // Assert
        expect(plain.status).toBe(200);
        expect(off.status).toBe(200);
        expect(world.settings.get(VENUE)?.allowsGroups).toBe(false);
    });
});

describe('the panel and the venue cancelling a group', () => {
    it('shows "x of y confirmed" and the birthday, and never a member id, name, email or the invite token', async () => {
        // Arrange
        const group = await seed({
            isBirthday: true,
            birthdayBenefitSnapshot: {
                titleI18n: { es: 'Postre gratis', en: 'Free dessert', pt: 'Sobremesa gratis' },
                descriptionI18n: { es: 'Para el cumpleañero', en: 'For you', pt: 'Para voce' },
                requiresId: true
            }
        });
        await world.members.create({
            reservationId: group.id,
            userId: MEMBER_A,
            displayName: 'Marta Secreta',
            status: M.CONFIRMED
        } as never);
        await world.members.create({
            reservationId: group.id,
            userId: OTHER_GUEST,
            displayName: 'Pedro Secreto',
            status: M.CONFIRMED
        } as never);

        // Act
        const response = await send('GET', `${base()}/reservations?date=2026-12-26`);
        const text = await response.text();
        const item = JSON.parse(text).data.items[0];

        // Assert
        expect(response.status).toBe(200);
        expect(item.group).toEqual({ name: 'Despedida de Sofi', confirmed: 3, size: 6 });
        expect(item.isBirthday).toBe(true);
        expect(item.birthday).toMatchObject({ requiresId: true });
        expect(text).not.toContain(MEMBER_A);
        expect(text).not.toContain(OTHER_GUEST);
        expect(text).not.toContain('Secreta');
        expect(text).not.toContain('Secreto');
        expect(text).not.toContain('a'.repeat(32));
        expect(text).not.toMatch(/email|inviteToken|userId/i);
    });

    it('an ordinary reservation has group null and isBirthday false', async () => {
        // Arrange
        await seed({ groupName: null, groupInviteToken: null });

        // Act
        const item = (await (await send('GET', `${base()}/reservations?date=2026-12-26`)).json())
            .data.items[0];

        // Assert
        expect(item.group).toBeNull();
        expect(item.isBirthday).toBe(false);
        expect(item.birthday).toBeNull();
    });

    it('cancelling a group releases its members and tells each one the venue cancelled', async () => {
        // Arrange
        const group = await seed();
        const member = await world.members.create({
            reservationId: group.id,
            userId: MEMBER_A,
            displayName: 'Marta',
            status: M.CONFIRMED
        } as never);

        // Act
        const response = await send('POST', `${base()}/reservations/${group.id}/cancel`, {
            note: 'Corte de luz'
        });

        // Assert
        expect(response.status).toBe(200);
        expect(world.members.rows.get(member.id)?.status).toBe(M.CANCELLED_BY_VENUE);
        expect(mocks.groupCancelled).toHaveBeenCalledTimes(1);
        const call = mocks.groupCancelled.mock.calls[0] as unknown as [
            { cancelledBy: string; data: { affectedMembers: Array<{ userId: string }> } }
        ];
        expect(call[0].cancelledBy).toBe('VENUE');
        expect(call[0].data.affectedMembers).toEqual([
            expect.objectContaining({ userId: MEMBER_A })
        ]);
    });

    it('accepting a group makes the invite link exist, and the owner view never carries it', async () => {
        // Arrange
        const requested = await seed({ status: S.REQUESTED, groupInviteToken: null });

        // Act
        const response = await send('POST', `${base()}/reservations/${requested.id}/accept`, {});
        const text = await response.text();

        // Assert
        expect(response.status).toBe(200);
        expect(world.reservations.rows.get(requested.id)?.groupInviteToken).toMatch(
            /^[0-9a-f]{32}$/
        );
        expect(text).not.toContain(world.reservations.rows.get(requested.id)?.groupInviteToken);
    });
});
