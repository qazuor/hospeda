import {
    ExperienceDepartureModel,
    ExperienceReservationModel,
    type ExperienceReservationRecord,
    experienceModel
} from '@repo/db';
import { ServiceErrorCode } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ExperienceReservationService } from '../../../src/services/experience-reservation/experience-reservation.service';
import type { Actor } from '../../../src/types';

vi.mock('@repo/db', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/db')>()),
    withTransaction: vi.fn(async (operation) => operation({}))
}));

const actor = {
    id: '11000000-0000-4000-8000-000000000001',
    name: 'Ana',
    emailVerified: true,
    roles: [],
    permissions: []
} as Actor;
const ownerId = '11000000-0000-4000-8000-000000000002';
const experienceId = '12000000-0000-4000-8000-000000000001';
const departureId = '13000000-0000-4000-8000-000000000001';
const reservationId = '14000000-0000-4000-8000-000000000001';
const now = new Date('2027-01-10T10:00:00.000Z');
const startsAt = new Date('2027-01-12T10:00:00.000Z');

const reservations = new ExperienceReservationModel();
const departures = new ExperienceDepartureModel();
const service = new ExperienceReservationService(reservations, departures, () => now);

const departure = {
    id: departureId,
    experienceId,
    startsAt,
    capacity: 8,
    status: 'SCHEDULED',
    manuallyFull: false
} as NonNullable<Awaited<ReturnType<typeof reservations.lockDeparture>>>;

const row = {
    id: reservationId,
    departureId,
    experienceId,
    userId: actor.id,
    partySize: 3,
    status: 'REQUESTED',
    expiresAt: new Date('2027-01-11T10:00:00.000Z'),
    requestedAt: now,
    shortCode: 'ABCD2345',
    decisionNote: null,
    contactName: 'Ana',
    contactPhone: '+5493442000000',
    note: null
} as NonNullable<Awaited<ReturnType<typeof reservations.findOne>>>;

const record: ExperienceReservationRecord = {
    reservation: row,
    startsAt,
    guideId: null,
    experience: { id: experienceId, name: 'Paseo', slug: 'paseo', ownerId }
};

const input = { departureId, partySize: 3, contactPhone: '+5493442555555' };
const allowance = vi.fn(async () => ({ enabled: true, limit: null as number | null }));

describe('ExperienceReservationService', () => {
    const listing = vi.spyOn(experienceModel, 'findOne');

    beforeEach(() => {
        vi.restoreAllMocks();
        allowance.mockResolvedValue({ enabled: true, limit: null });
        vi.spyOn(experienceModel, 'findOne').mockResolvedValue({
            id: experienceId,
            ownerId,
            acceptsReservations: true
        } as NonNullable<Awaited<ReturnType<typeof listing>>>);
        vi.spyOn(departures, 'findOne').mockResolvedValue(departure);
        vi.spyOn(departures, 'listUpcoming').mockResolvedValue([departure]);
        vi.spyOn(departures, 'update').mockResolvedValue(departure);
        vi.spyOn(reservations, 'lockUser').mockResolvedValue(undefined);
        vi.spyOn(reservations, 'lockDeparture').mockResolvedValue(departure);
        vi.spyOn(reservations, 'hasLive').mockResolvedValue(false);
        vi.spyOn(reservations, 'countPending').mockResolvedValue(0);
        vi.spyOn(reservations, 'tallies').mockResolvedValue(new Map());
        vi.spyOn(reservations, 'create').mockResolvedValue(row);
        vi.spyOn(reservations, 'update').mockResolvedValue(row);
        vi.spyOn(reservations, 'findOne').mockResolvedValue(row);
        vi.spyOn(reservations, 'lockReservation').mockResolvedValue(row);
        vi.spyOn(reservations, 'listRecords').mockResolvedValue([record]);
    });

    const request = () => service.request({ actor, input, ownerAllowance: allowance });

    it('creates a pending request that expires 24 h later', async () => {
        const result = await request();

        expect(result.error).toBeUndefined();
        expect(reservations.create).toHaveBeenCalledWith(
            expect.objectContaining({
                status: 'REQUESTED',
                contactName: 'Ana',
                expiresAt: new Date('2027-01-11T10:00:00.000Z')
            }),
            expect.anything()
        );
    });

    it.each([
        [
            'NO_AVAILABILITY',
            () =>
                vi
                    .spyOn(reservations, 'tallies')
                    .mockResolvedValue(new Map([[departureId, { confirmed: 6, pending: 0 }]]))
        ],
        ['DUPLICATE_REQUEST', () => vi.spyOn(reservations, 'hasLive').mockResolvedValue(true)],
        [
            'PENDING_LIMIT_REACHED',
            () => vi.spyOn(reservations, 'countPending').mockResolvedValue(3)
        ],
        [
            'RESERVATIONS_DISABLED',
            () => allowance.mockResolvedValue({ enabled: false, limit: null })
        ],
        ['RESERVATIONS_DISABLED', () => vi.spyOn(departures, 'listUpcoming').mockResolvedValue([])]
    ])('refuses with %s and writes nothing', async (reason, arrange) => {
        arrange();

        const result = await request();

        expect(result.error?.reason).toBe(reason);
        expect(reservations.create).not.toHaveBeenCalled();
    });

    it('refuses an unverified email', async () => {
        const result = await service.request({
            actor: { ...actor, emailVerified: false },
            input,
            ownerAllowance: allowance
        });

        expect(result.error?.code).toBe(ServiceErrorCode.EMAIL_NOT_VERIFIED);
    });

    it('answers NO_AVAILABILITY on confirm when the seats no longer fit', async () => {
        vi.spyOn(reservations, 'tallies').mockResolvedValue(
            new Map([[departureId, { confirmed: 6, pending: 0 }]])
        );

        const result = await service.decide({
            actor: { ...actor, id: ownerId },
            experienceId,
            reservationId,
            action: 'ACCEPT'
        });

        expect(result.error?.reason).toBe('NO_AVAILABILITY');
        expect(reservations.update).not.toHaveBeenCalled();
    });

    it('marks the departure FULL when the confirmation takes the last seats', async () => {
        vi.spyOn(reservations, 'tallies')
            .mockResolvedValueOnce(new Map([[departureId, { confirmed: 5, pending: 1 }]]))
            .mockResolvedValue(new Map([[departureId, { confirmed: 8, pending: 0 }]]));

        await service.decide({
            actor: { ...actor, id: ownerId },
            experienceId,
            reservationId,
            action: 'ACCEPT'
        });

        expect(departures.update).toHaveBeenCalledWith(
            { id: departureId },
            expect.objectContaining({ status: 'FULL' }),
            expect.anything()
        );
    });

    const decideAsOwner = (action: 'ACCEPT' | 'CANCEL_BY_OWNER', target = service) =>
        target.decide({
            actor: { ...actor, id: ownerId },
            experienceId,
            reservationId,
            action
        });

    it('answers 404 when the owner decides on a reservation of another experience', async () => {
        const foreign = { ...row, experienceId: '12000000-0000-4000-8000-000000000009' };
        // Honors the filter like the database does: without `experienceId` it matches.
        vi.spyOn(reservations, 'findOne').mockImplementation(async (where) => {
            const wanted = (where as { experienceId?: string }).experienceId;
            return wanted === undefined || wanted === foreign.experienceId ? foreign : null;
        });
        vi.spyOn(reservations, 'lockReservation').mockResolvedValue(foreign);

        const result = await decideAsOwner('ACCEPT');

        expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        expect(reservations.update).not.toHaveBeenCalled();
    });

    it('reopens a FULL departure when a confirmed reservation is cancelled (AC-5)', async () => {
        const confirmed = { ...row, status: 'CONFIRMED' as const };
        vi.spyOn(reservations, 'lockDeparture').mockResolvedValue({
            ...departure,
            status: 'FULL'
        });
        vi.spyOn(reservations, 'findOne').mockResolvedValue(confirmed);
        vi.spyOn(reservations, 'lockReservation').mockResolvedValue(confirmed);
        vi.spyOn(reservations, 'tallies').mockResolvedValue(
            new Map([[departureId, { confirmed: 5, pending: 0 }]])
        );

        const result = await decideAsOwner('CANCEL_BY_OWNER');

        expect(result.data?.releasedSeats).toBe(true);
        expect(departures.update).toHaveBeenCalledWith(
            { id: departureId },
            expect.objectContaining({ status: 'SCHEDULED' }),
            expect.anything()
        );
    });

    it('checks the answer deadline against the time after the locks', async () => {
        let clock = now;
        vi.spyOn(reservations, 'lockReservation').mockImplementation(async () => {
            clock = row.expiresAt;
            return row;
        });
        const slow = new ExperienceReservationService(reservations, departures, () => clock);

        const result = await decideAsOwner('ACCEPT', slow);

        expect(result.error?.reason).toBe('INVALID_TRANSITION');
        expect(reservations.update).not.toHaveBeenCalled();
    });

    it('refuses an owner cancellation once the departure started', async () => {
        const confirmed = { ...row, status: 'CONFIRMED' as const };
        vi.spyOn(reservations, 'lockDeparture').mockResolvedValue({ ...departure, startsAt: now });
        vi.spyOn(reservations, 'findOne').mockResolvedValue(confirmed);
        vi.spyOn(reservations, 'lockReservation').mockResolvedValue(confirmed);

        const result = await decideAsOwner('CANCEL_BY_OWNER');

        expect(result.error?.reason).toBe('DEPARTURE_STARTED');
        expect(reservations.update).not.toHaveBeenCalled();
    });

    it('checks the booking lead against the locked departure', async () => {
        vi.spyOn(reservations, 'lockDeparture').mockResolvedValue({
            ...departure,
            startsAt: now
        });

        const result = await request();

        expect(result.error?.reason).toBe('OUTSIDE_BOOKING_WINDOW');
        expect(reservations.create).not.toHaveBeenCalled();
    });

    it('answers 404 for a foreign experience and for a foreign reservation', async () => {
        vi.spyOn(experienceModel, 'findOne').mockResolvedValueOnce(null);
        const foreignExperience = await service.listForOwner({ actor, experienceId });
        vi.spyOn(reservations, 'findOne').mockResolvedValue(null);
        const foreignReservation = await service.cancelByGuest({ actor, reservationId });

        expect(foreignExperience.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        expect(foreignReservation.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        expect(reservations.findOne).toHaveBeenCalledWith({
            id: reservationId,
            userId: actor.id,
            deletedAt: null
        });
    });
});
