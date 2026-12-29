/**
 * VenueReservationService (HOS-2275) against in-memory models.
 *
 * Covers the request validation ORDER, the capacity rule (including the
 * concurrency case of AC-4 at the unit level), the transitions and their
 * authorization, expiry, anonymization and the views' privacy. The fakes
 * (`./fakes`) hold a real per-venue lock, so a request that read the sum
 * without it would oversell and these tests would fail.
 */
import {
    PermissionEnum,
    PublicationStatusEnum,
    RoleEnum,
    VenueReservationStatusEnum as S,
    ServiceErrorCode,
    type VenueReservation,
    type VenueReservationSetting
} from '@repo/schemas';
import { beforeEach, describe, expect, it } from 'vitest';
import { VenueReservationService } from '../../../src/services/venue-reservation/venue-reservation.service';
import type { Actor } from '../../../src/types';
import { FakeReservationModel, FakeSettingModel, runInFakeTransaction } from './fakes';

const VENUE_ID = '11111111-1111-4111-8111-111111111111';
const OWNER_ID = '22222222-2222-4222-8222-222222222222';
const GUEST_ID = '33333333-3333-4333-8333-333333333333';
const OTHER_GUEST_ID = '44444444-4444-4444-8444-444444444444';
const NOW = new Date('2026-12-20T15:00:00Z');

const owner: Actor = {
    id: OWNER_ID,
    roles: [RoleEnum.HOST],
    permissions: [PermissionEnum.VENUE_EDIT_OWN]
};
const stranger: Actor = {
    id: '55555555-5555-4555-8555-555555555555',
    roles: [RoleEnum.HOST],
    permissions: [PermissionEnum.VENUE_EDIT_OWN]
};
const guest = (id = GUEST_ID, extra: Partial<Actor> = {}): Actor => ({
    id,
    roles: [RoleEnum.USER],
    permissions: [],
    emailVerified: true,
    name: 'Lucía',
    ...extra
});

let businessLines: string[];
let openingHours: unknown;
let publicationStatus: string;
let settings: Map<string, VenueReservationSetting>;
let reservations: FakeReservationModel;
let codeSeq: number;

const venueModel = {
    findById: async (id: string) =>
        id === VENUE_ID
            ? {
                  id: VENUE_ID,
                  name: 'Parrilla Don José',
                  slug: 'parrilla-don-jose',
                  ownerId: OWNER_ID,
                  businessLines,
                  openingHours,
                  publicationStatus,
                  deletedAt: null
              }
            : null,
    findByIds: async (ids: readonly string[]) =>
        ids.includes(VENUE_ID)
            ? [
                  {
                      id: VENUE_ID,
                      name: 'Parrilla Don José',
                      slug: 'parrilla-don-jose',
                      ownerId: OWNER_ID
                  }
              ]
            : []
};

function makeService(now: Date = NOW) {
    return new VenueReservationService({
        reservationModel: reservations as never,
        settingModel: new FakeSettingModel(settings) as never,
        venueModel: venueModel as never,
        runInTransaction: runInFakeTransaction,
        now: () => now,
        newShortCode: () => `CODE${String(++codeSeq).padStart(4, '0')}`
    });
}

const setCapacity = (totalCapacity: number, isEnabled = true) =>
    settings.set(VENUE_ID, {
        id: 'setting-1',
        venueId: VENUE_ID,
        totalCapacity,
        isEnabled,
        deletedAt: null
    } as unknown as VenueReservationSetting);

const entitledOwner = async () => true;

const body = (over: Record<string, unknown> = {}) => ({
    venueId: VENUE_ID,
    kind: 'TABLE',
    date: '2026-12-26',
    time: '21:00',
    partySize: 2,
    phone: '+54 9 3442 123456',
    ...over
});

beforeEach(() => {
    businessLines = ['food'];
    openingHours = null;
    publicationStatus = PublicationStatusEnum.PUBLISHED;
    settings = new Map();
    reservations = new FakeReservationModel(settings);
    codeSeq = 0;
    setCapacity(40);
});

describe('request: validation order and refusals', () => {
    it('refuses with RESERVATIONS_DISABLED and holds nothing when the owner plan lacks the key', async () => {
        // Act
        const result = await makeService().request({
            actor: guest(),
            input: body(),
            isOwnerEntitled: async () => false,
            isOwnerGroupEntitled: entitledOwner
        });

        // Assert
        expect(result.error?.reason).toBe('RESERVATIONS_DISABLED');
        expect(reservations.rows.size).toBe(0);
    });

    it('creates a REQUESTED reservation with expiry, E.164 phone and a short code', async () => {
        // Act
        const result = await makeService().request({
            isOwnerEntitled: entitledOwner,
            isOwnerGroupEntitled: entitledOwner,
            actor: guest(),
            input: body()
        });

        // Assert
        expect(result.error).toBeUndefined();
        const row = result.data!.reservation;
        expect(row.status).toBe(S.REQUESTED);
        expect(row.contactPhone).toBe('+5493442123456');
        expect(row.contactName).toBe('Lucía');
        expect(row.shortCode).toBe('CODE0001');
        // 26 Dec 21:00 BA is 6 days away, so the 24h window wins.
        expect(row.expiresAt.toISOString()).toBe('2026-12-21T15:00:00.000Z');
        expect(result.data!.venue.ownerId).toBe(OWNER_ID);
    });

    it('refuses an unverified email before anything else', async () => {
        const result = await makeService().request({
            isOwnerEntitled: entitledOwner,
            isOwnerGroupEntitled: entitledOwner,
            actor: guest(GUEST_ID, { emailVerified: false }),
            input: body({ partySize: 999 })
        });
        expect(result.error?.code).toBe(ServiceErrorCode.EMAIL_NOT_VERIFIED);
    });

    it('rejects a party size outside 1..50 as VALIDATION_ERROR (AC-11)', async () => {
        for (const partySize of [0, 51]) {
            const result = await makeService().request({
                isOwnerEntitled: entitledOwner,
                isOwnerGroupEntitled: entitledOwner,
                actor: guest(),
                input: body({ partySize })
            });
            expect(result.error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        }
    });

    it('rejects a party larger than the capacity with PARTY_SIZE_EXCEEDS_CAPACITY', async () => {
        setCapacity(5);
        const result = await makeService().request({
            isOwnerEntitled: entitledOwner,
            isOwnerGroupEntitled: entitledOwner,
            actor: guest(),
            input: body({ partySize: 6 })
        });
        expect(result.error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        expect(result.error?.reason).toBe('PARTY_SIZE_EXCEEDS_CAPACITY');
    });

    it('judges the window BEFORE the venue state: out of window and disabled answers the window', async () => {
        setCapacity(40, false);
        const result = await makeService().request({
            isOwnerEntitled: entitledOwner,
            isOwnerGroupEntitled: entitledOwner,
            actor: guest(),
            input: body({ date: '2026-12-20', time: '13:00' })
        });
        expect(result.error?.reason).toBe('OUTSIDE_BOOKING_WINDOW');
    });

    it('refuses a date more than 60 days out', async () => {
        const result = await makeService().request({
            isOwnerEntitled: entitledOwner,
            isOwnerGroupEntitled: entitledOwner,
            actor: guest(),
            input: body({ date: '2027-03-01' })
        });
        expect(result.error?.reason).toBe('OUTSIDE_BOOKING_WINDOW');
    });

    it('judges "enabled" BEFORE the party size: disabled and oversized answers disabled', async () => {
        setCapacity(5, false);
        const result = await makeService().request({
            isOwnerEntitled: entitledOwner,
            isOwnerGroupEntitled: entitledOwner,
            actor: guest(),
            input: body({ partySize: 6 })
        });
        expect(result.error?.code).toBe(ServiceErrorCode.ALREADY_EXISTS);
        expect(result.error?.reason).toBe('RESERVATIONS_DISABLED');
    });

    it('answers NOT_FOUND for a venue that is not published', async () => {
        publicationStatus = PublicationStatusEnum.DRAFT;
        const result = await makeService().request({
            isOwnerEntitled: entitledOwner,
            isOwnerGroupEntitled: entitledOwner,
            actor: guest(),
            input: body()
        });
        expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
    });

    it('refuses a VIP request at a food-only venue (AC-1)', async () => {
        const result = await makeService().request({
            isOwnerEntitled: entitledOwner,
            isOwnerGroupEntitled: entitledOwner,
            actor: guest(),
            input: body({ kind: 'VIP' })
        });
        expect(result.error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        expect(result.error?.reason).toBe('KIND_NOT_ALLOWED_FOR_BUSINESS_LINE');
    });

    it('lets a venue with both lines take both kinds', async () => {
        businessLines = ['food', 'nightlife'];
        const table = await makeService().request({
            isOwnerEntitled: entitledOwner,
            isOwnerGroupEntitled: entitledOwner,
            actor: guest(),
            input: body({ kind: 'TABLE' })
        });
        const vip = await makeService().request({
            isOwnerEntitled: entitledOwner,
            isOwnerGroupEntitled: entitledOwner,
            actor: guest(),
            input: body({ kind: 'VIP', time: '22:00' })
        });
        expect(table.error).toBeUndefined();
        expect(vip.error).toBeUndefined();
    });

    it('judges the kind BEFORE the pending cap', async () => {
        for (const time of ['20:00', '20:30', '21:00']) {
            await makeService().request({
                isOwnerEntitled: entitledOwner,
                isOwnerGroupEntitled: entitledOwner,
                actor: guest(),
                input: body({ time })
            });
        }
        const result = await makeService().request({
            isOwnerEntitled: entitledOwner,
            isOwnerGroupEntitled: entitledOwner,
            actor: guest(),
            input: body({ kind: 'VIP', time: '22:00' })
        });
        expect(result.error?.reason).toBe('KIND_NOT_ALLOWED_FOR_BUSINESS_LINE');
    });

    it('refuses a 4th pending request of the same user at the same venue (AC-13)', async () => {
        for (const time of ['20:00', '20:30', '21:00']) {
            const ok = await makeService().request({
                isOwnerEntitled: entitledOwner,
                isOwnerGroupEntitled: entitledOwner,
                actor: guest(),
                input: body({ time })
            });
            expect(ok.error).toBeUndefined();
        }
        const result = await makeService().request({
            isOwnerEntitled: entitledOwner,
            isOwnerGroupEntitled: entitledOwner,
            actor: guest(),
            input: body({ time: '22:00' })
        });
        expect(result.error?.code).toBe(ServiceErrorCode.ALREADY_EXISTS);
        expect(result.error?.reason).toBe('PENDING_LIMIT_REACHED');
    });

    it('answers the double click with one row and a DUPLICATE_REQUEST (AC-12)', async () => {
        const first = await makeService().request({
            isOwnerEntitled: entitledOwner,
            isOwnerGroupEntitled: entitledOwner,
            actor: guest(),
            input: body()
        });
        const second = await makeService().request({
            isOwnerEntitled: entitledOwner,
            isOwnerGroupEntitled: entitledOwner,
            actor: guest(),
            input: body()
        });
        expect(first.error).toBeUndefined();
        expect(second.error?.reason).toBe('DUPLICATE_REQUEST');
        expect(reservations.rows.size).toBe(1);
    });

    it('validates the arrival against loaded opening hours LAST', async () => {
        businessLines = ['food', 'nightlife'];
        openingHours = {
            timezone: 'America/Argentina/Buenos_Aires',
            days: Object.fromEntries(
                ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((d) => [
                    d,
                    { closed: false, shifts: [{ open: '20:00', close: '23:00' }] }
                ])
            )
        };
        const result = await makeService().request({
            isOwnerEntitled: entitledOwner,
            isOwnerGroupEntitled: entitledOwner,
            actor: guest(),
            input: body({ time: '12:00' })
        });
        expect(result.error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        expect(result.error?.reason).toBe('OUTSIDE_OPENING_HOURS');
    });
});

describe('request: capacity (AC-3, AC-4, AC-4b)', () => {
    it('refuses a party that does not fit and accepts one that does (AC-3)', async () => {
        setCapacity(10);
        await makeService().request({
            isOwnerEntitled: entitledOwner,
            isOwnerGroupEntitled: entitledOwner,
            actor: guest(OTHER_GUEST_ID),
            input: body({ partySize: 8 })
        });

        const tooBig = await makeService().request({
            isOwnerEntitled: entitledOwner,
            isOwnerGroupEntitled: entitledOwner,
            actor: guest(),
            input: body({ partySize: 4 })
        });
        const fits = await makeService().request({
            isOwnerEntitled: entitledOwner,
            isOwnerGroupEntitled: entitledOwner,
            actor: guest(),
            input: body({ partySize: 2 })
        });

        expect(tooBig.error?.code).toBe(ServiceErrorCode.ALREADY_EXISTS);
        expect(tooBig.error?.reason).toBe('NO_AVAILABILITY');
        expect(fits.error).toBeUndefined();
    });

    it('lets exactly capacity people in (the boundary is inclusive)', async () => {
        setCapacity(10);
        const result = await makeService().request({
            isOwnerEntitled: entitledOwner,
            isOwnerGroupEntitled: entitledOwner,
            actor: guest(),
            input: body({ partySize: 10 })
        });
        expect(result.error).toBeUndefined();
    });

    it('holds EXACTLY 10 people when 20 one-person requests race for capacity 10 (AC-4)', async () => {
        // Arrange
        setCapacity(10);
        const service = makeService();
        const guests = Array.from(
            { length: 20 },
            (_, i) => `00000000-0000-4000-9000-${String(i).padStart(12, '0')}`
        );

        // Act
        const results = await Promise.all(
            guests.map((id) =>
                service.request({
                    isOwnerEntitled: entitledOwner,
                    isOwnerGroupEntitled: entitledOwner,
                    actor: guest(id),
                    input: body({ partySize: 1 })
                })
            )
        );

        // Assert
        const ok = results.filter((r) => !r.error);
        const refused = results.filter((r) => r.error?.reason === 'NO_AVAILABILITY');
        expect(ok).toHaveLength(10);
        expect(refused).toHaveLength(10);
        const held = await reservations.sumHeldPeople({
            venueId: VENUE_ID,
            reservationDate: '2026-12-26'
        });
        expect(held).toBe(10);
    });

    it('counts a night only against its own date', async () => {
        setCapacity(4);
        await makeService().request({
            isOwnerEntitled: entitledOwner,
            isOwnerGroupEntitled: entitledOwner,
            actor: guest(),
            input: body({ partySize: 4 })
        });
        const otherNight = await makeService().request({
            isOwnerEntitled: entitledOwner,
            isOwnerGroupEntitled: entitledOwner,
            actor: guest(OTHER_GUEST_ID),
            input: body({ date: '2026-12-27', partySize: 4 })
        });
        expect(otherNight.error).toBeUndefined();
    });

    it('releases the people when a request is rejected or expires (AC-4b)', async () => {
        setCapacity(4);
        const service = makeService();
        const first = await service.request({
            isOwnerEntitled: entitledOwner,
            isOwnerGroupEntitled: entitledOwner,
            actor: guest(),
            input: body({ partySize: 4 })
        });
        const blocked = await service.request({
            isOwnerEntitled: entitledOwner,
            isOwnerGroupEntitled: entitledOwner,
            actor: guest(OTHER_GUEST_ID),
            input: body({ partySize: 1 })
        });
        expect(blocked.error?.reason).toBe('NO_AVAILABILITY');

        await service.reject({
            actor: owner,
            venueId: VENUE_ID,
            reservationId: first.data!.reservation.id
        });
        const afterReject = await service.request({
            isOwnerEntitled: entitledOwner,
            isOwnerGroupEntitled: entitledOwner,
            actor: guest(OTHER_GUEST_ID),
            input: body({ partySize: 4 })
        });
        expect(afterReject.error).toBeUndefined();

        // The new one expires: a later sweep frees it again.
        await makeService(new Date('2026-12-22T00:00:00Z')).expireOverdue();
        const afterExpiry = await makeService().request({
            isOwnerEntitled: entitledOwner,
            isOwnerGroupEntitled: entitledOwner,
            actor: guest(GUEST_ID),
            input: body({ partySize: 4, time: '22:00' })
        });
        expect(afterExpiry.error).toBeUndefined();
    });
});

describe('availability (AC-15)', () => {
    it('answers only { date, available }', async () => {
        setCapacity(10);
        const result = await makeService().availability({
            venueId: VENUE_ID,
            date: '2026-12-26',
            partySize: 4
        });
        expect(result.data).toEqual({ date: '2026-12-26', available: true });
    });

    it('says false when the party does not fit, the venue paused, or there is no setting', async () => {
        setCapacity(10);
        await makeService().request({
            isOwnerEntitled: entitledOwner,
            isOwnerGroupEntitled: entitledOwner,
            actor: guest(),
            input: body({ partySize: 8 })
        });
        const full = await makeService().availability({
            venueId: VENUE_ID,
            date: '2026-12-26',
            partySize: 4
        });
        setCapacity(10, false);
        const paused = await makeService().availability({
            venueId: VENUE_ID,
            date: '2026-12-26',
            partySize: 1
        });
        settings.clear();
        const none = await makeService().availability({
            venueId: VENUE_ID,
            date: '2026-12-26',
            partySize: 1
        });
        expect([full.data?.available, paused.data?.available, none.data?.available]).toEqual([
            false,
            false,
            false
        ]);
    });
});

describe('transitions and authorization', () => {
    async function requested() {
        const created = await makeService().request({
            isOwnerEntitled: entitledOwner,
            isOwnerGroupEntitled: entitledOwner,
            actor: guest(),
            input: body()
        });
        return created.data!.reservation;
    }

    it('accepts a request, then answers INVALID_TRANSITION on a second accept (AC-6)', async () => {
        const row = await requested();
        const service = makeService();

        const first = await service.accept({
            actor: owner,
            venueId: VENUE_ID,
            reservationId: row.id
        });
        const second = await service.accept({
            actor: owner,
            venueId: VENUE_ID,
            reservationId: row.id
        });

        expect(first.data?.reservation.status).toBe(S.CONFIRMED);
        expect(first.data?.reservation.decidedById).toBe(OWNER_ID);
        expect(second.error?.code).toBe(ServiceErrorCode.ALREADY_EXISTS);
        expect(second.error?.reason).toBe('INVALID_TRANSITION');
    });

    it('cannot accept a request whose time ran out even before the cron swept it', async () => {
        const row = await requested();
        const result = await makeService(new Date('2026-12-22T00:00:00Z')).accept({
            actor: owner,
            venueId: VENUE_ID,
            reservationId: row.id
        });
        expect(result.error?.reason).toBe('INVALID_TRANSITION');
    });

    it('stores the venue note on a rejection', async () => {
        const row = await requested();
        const result = await makeService().reject({
            actor: owner,
            venueId: VENUE_ID,
            reservationId: row.id,
            note: 'Evento privado'
        });
        expect(result.data?.reservation.status).toBe(S.REJECTED);
        expect(result.data?.reservation.decisionNote).toBe('Evento privado');
    });

    it('checks in and marks no-show only from CONFIRMED', async () => {
        const row = await requested();
        const service = makeService();
        const early = await service.checkIn({
            actor: owner,
            venueId: VENUE_ID,
            reservationId: row.id
        });
        await service.accept({ actor: owner, venueId: VENUE_ID, reservationId: row.id });
        // The reservation is for 2026-12-26: attendance is marked from that day on.
        const onTheDay = makeService(new Date('2026-12-26T15:00:00Z'));
        const checkedIn = await onTheDay.checkIn({
            actor: owner,
            venueId: VENUE_ID,
            reservationId: row.id
        });
        const noShowAfter = await onTheDay.markNoShow({
            actor: owner,
            venueId: VENUE_ID,
            reservationId: row.id
        });
        expect(early.error?.reason).toBe('INVALID_TRANSITION');
        expect(checkedIn.data?.reservation.status).toBe(S.CHECKED_IN);
        expect(noShowAfter.error?.reason).toBe('INVALID_TRANSITION');
    });

    it('refuses check-in before the reservation day and allows it from its first minute', async () => {
        const row = await requested();
        await makeService().accept({ actor: owner, venueId: VENUE_ID, reservationId: row.id });
        const input = { actor: owner, venueId: VENUE_ID, reservationId: row.id };

        // 2026-12-25 23:59 in Buenos Aires.
        const eve = await makeService(new Date('2026-12-26T02:59:00Z')).checkIn(input);
        // 2026-12-26 00:00 in Buenos Aires.
        const onTheDay = await makeService(new Date('2026-12-26T03:00:00Z')).checkIn(input);

        expect(eve.error?.code).toBe('ALREADY_EXISTS');
        expect(eve.error?.reason).toBe('TOO_EARLY_TO_MARK');
        expect(onTheDay.data?.reservation.status).toBe(S.CHECKED_IN);
    });

    it('answers 404 to a venue operation from someone who does not own the listing', async () => {
        const row = await requested();
        const result = await makeService().accept({
            actor: stranger,
            venueId: VENUE_ID,
            reservationId: row.id
        });
        expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
    });

    it('answers 404 for a reservation id of another venue', async () => {
        const result = await makeService().accept({
            actor: owner,
            venueId: VENUE_ID,
            reservationId: '99999999-9999-4999-8999-999999999999'
        });
        expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
    });

    it('lets the guest cancel up to 2h before the arrival and not after (AC-8)', async () => {
        const row = await requested();
        // Arrival: 26 Dec 21:00 BA = 27 Dec 00:00Z. Cutoff: 26 Dec 22:00Z.
        const late = await makeService(new Date('2026-12-26T22:00:01Z')).cancelByGuest({
            actor: guest(),
            reservationId: row.id
        });
        const ontime = await makeService(new Date('2026-12-26T22:00:00Z')).cancelByGuest({
            actor: guest(),
            reservationId: row.id
        });

        expect(late.error?.code).toBe(ServiceErrorCode.ALREADY_EXISTS);
        expect(late.error?.reason).toBe('TOO_LATE_TO_CANCEL');
        expect(ontime.data?.reservation.status).toBe(S.CANCELLED_BY_GUEST);
    });

    it("answers 404 when a guest cancels someone else's reservation (AC-9)", async () => {
        const row = await requested();
        const result = await makeService().cancelByGuest({
            actor: guest(OTHER_GUEST_ID),
            reservationId: row.id
        });
        expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
    });

    it('lets the venue cancel a confirmed reservation', async () => {
        const row = await requested();
        const service = makeService();
        await service.accept({ actor: owner, venueId: VENUE_ID, reservationId: row.id });
        const result = await service.cancelByVenue({
            actor: owner,
            venueId: VENUE_ID,
            reservationId: row.id,
            note: 'Cerramos'
        });
        expect(result.data?.reservation.status).toBe(S.CANCELLED_BY_VENUE);
        expect(result.data?.reservation.decisionNote).toBe('Cerramos');
    });
});

describe('crons: expiry and anonymization', () => {
    it('expires only the overdue requests, once, and returns them for the email (AC-7)', async () => {
        const overdue = await makeService().request({
            isOwnerEntitled: entitledOwner,
            isOwnerGroupEntitled: entitledOwner,
            actor: guest(),
            input: body()
        });
        const later = await makeService().request({
            isOwnerEntitled: entitledOwner,
            isOwnerGroupEntitled: entitledOwner,
            actor: guest(OTHER_GUEST_ID),
            input: body({ time: '22:00' })
        });
        const sweep = makeService(new Date('2026-12-21T15:00:00Z'));

        const first = await sweep.expireOverdue();
        const second = await sweep.expireOverdue();

        expect(first.data?.expired.map((e) => e.reservation.id).sort()).toEqual(
            [overdue.data!.reservation.id, later.data!.reservation.id].sort()
        );
        expect(first.data?.expired[0]?.venue.name).toBe('Parrilla Don José');
        expect(second.data?.expired).toHaveLength(0);
    });

    it('leaves alone a request the venue already accepted', async () => {
        const row = await makeService().request({
            isOwnerEntitled: entitledOwner,
            isOwnerGroupEntitled: entitledOwner,
            actor: guest(),
            input: body()
        });
        await makeService().accept({
            actor: owner,
            venueId: VENUE_ID,
            reservationId: row.data!.reservation.id
        });
        const sweep = await makeService(new Date('2026-12-22T00:00:00Z')).expireOverdue();
        expect(sweep.data?.expired).toHaveLength(0);
    });

    it('anonymizes name, phone and note 90 days after the date, and only once (AC-16)', async () => {
        const created = await makeService().request({
            isOwnerEntitled: entitledOwner,
            isOwnerGroupEntitled: entitledOwner,
            actor: guest(),
            input: body({ note: 'Cumpleaños' })
        });
        const id = created.data!.reservation.id;
        // 2026-12-26 + 90 days = 2027-03-26.
        const dayBefore = await makeService(new Date('2027-03-25T12:00:00Z')).anonymizeOverdue();
        const onDay = await makeService(new Date('2027-03-26T12:00:00Z')).anonymizeOverdue();
        const again = await makeService(new Date('2027-03-27T12:00:00Z')).anonymizeOverdue();

        const row = reservations.rows.get(id) as VenueReservation;
        expect(dayBefore.data?.anonymized).toBe(0);
        expect(onDay.data?.anonymized).toBe(1);
        expect(again.data?.anonymized).toBe(0);
        expect(row.contactName).toBeNull();
        expect(row.contactPhone).toBeNull();
        expect(row.note).toBeNull();
        expect(row.anonymizedAt).toBeInstanceOf(Date);
    });
});

describe('views and the no-show counter (AC-17)', () => {
    it('shows the venue the guest data and the no-show count, never an email or account id', async () => {
        const service = makeService();
        const one = await service.request({
            isOwnerEntitled: entitledOwner,
            isOwnerGroupEntitled: entitledOwner,
            actor: guest(),
            input: body({ time: '20:00' })
        });
        const two = await service.request({
            isOwnerEntitled: entitledOwner,
            isOwnerGroupEntitled: entitledOwner,
            actor: guest(),
            input: body({ time: '21:00' })
        });
        for (const r of [one, two]) {
            await service.accept({
                actor: owner,
                venueId: VENUE_ID,
                reservationId: r.data!.reservation.id
            });
        }
        await service.markNoShow({
            actor: owner,
            venueId: VENUE_ID,
            reservationId: one.data!.reservation.id
        });

        const day = await service.listForDay({
            actor: owner,
            venueId: VENUE_ID,
            query: { date: '2026-12-26' }
        });

        expect(day.error).toBeUndefined();
        expect(day.data?.items).toHaveLength(2);
        // The row marked as absent does not count itself; the other one sees one (P-058).
        expect(day.data!.items.map((item) => `${item.status}:${item.noShowCount}`).sort()).toEqual([
            `${S.CONFIRMED}:1`,
            `${S.NO_SHOW}:0`
        ]);
        for (const item of day.data!.items) {
            expect(item.contactName).toBe('Lucía');
            expect(item).not.toHaveProperty('userId');
            expect(item).not.toHaveProperty('email');
        }
    });

    it('stops counting a no-show once its row is anonymized', async () => {
        const service = makeService();
        const created = await service.request({
            isOwnerEntitled: entitledOwner,
            isOwnerGroupEntitled: entitledOwner,
            actor: guest(),
            input: body()
        });
        const id = created.data!.reservation.id;
        await service.accept({ actor: owner, venueId: VENUE_ID, reservationId: id });
        await service.markNoShow({ actor: owner, venueId: VENUE_ID, reservationId: id });
        const anon = makeService(new Date('2027-03-26T12:00:00Z'));
        await anon.anonymizeOverdue();

        const counts = await reservations.countNoShowsByUser({
            venueId: VENUE_ID,
            userIds: [GUEST_ID]
        });
        expect(counts.get(GUEST_ID) ?? 0).toBe(0);
    });

    it("lists only the guest's own reservations", async () => {
        const service = makeService();
        await service.request({
            isOwnerEntitled: entitledOwner,
            isOwnerGroupEntitled: entitledOwner,
            actor: guest(),
            input: body()
        });
        await service.request({
            isOwnerEntitled: entitledOwner,
            isOwnerGroupEntitled: entitledOwner,
            actor: guest(OTHER_GUEST_ID),
            input: body({ time: '22:00' })
        });
        const mine = await service.listForGuest({ actor: guest() });
        expect(mine.data?.items).toHaveLength(1);
        expect(mine.data?.items[0]?.venueName).toBe('Parrilla Don José');
    });
});

describe('configureCapacity', () => {
    it('creates the setting and then updates it', async () => {
        settings.clear();
        const service = makeService();
        const created = await service.configureCapacity({
            actor: owner,
            venueId: VENUE_ID,
            input: { totalCapacity: 40, isEnabled: true }
        });
        const updated = await service.configureCapacity({
            actor: owner,
            venueId: VENUE_ID,
            input: { totalCapacity: 60, isEnabled: false }
        });
        expect(created.data).toEqual({
            venueId: VENUE_ID,
            totalCapacity: 40,
            isEnabled: true,
            allowsGroups: false
        });
        expect(updated.data).toEqual({
            venueId: VENUE_ID,
            totalCapacity: 60,
            isEnabled: false,
            allowsGroups: false
        });
        expect(settings.get(VENUE_ID)?.totalCapacity).toBe(60);
    });

    it.each([0, 5001, 1.5])('rejects a capacity of %s', async (totalCapacity) => {
        const result = await makeService().configureCapacity({
            actor: owner,
            venueId: VENUE_ID,
            input: { totalCapacity, isEnabled: true }
        });
        expect(result.error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
    });

    it('answers 404 to a non-owner', async () => {
        const result = await makeService().configureCapacity({
            actor: stranger,
            venueId: VENUE_ID,
            input: { totalCapacity: 40, isEnabled: true }
        });
        expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
    });
});
