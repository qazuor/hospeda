import {
    ExperienceDepartureModel,
    ExperienceGuideModel,
    ExperienceReservationModel,
    experienceModel
} from '@repo/db';
import { PermissionEnum, ServiceErrorCode, UNLIMITED_LIMIT_VALUE } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ExperienceDepartureService } from '../../../src/services/experience/experience-departure.service';
import { type Actor, ServiceError } from '../../../src/types';
import { serviceLogger } from '../../../src/utils/service-logger';

vi.mock('@repo/db', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/db')>()),
    withTransaction: vi.fn(async (operation) => operation({}))
}));

const actor: Actor = { id: '11000000-0000-4000-8000-000000000001', roles: [], permissions: [] };
const experienceId = '12000000-0000-4000-8000-000000000001';
const departureId = '13000000-0000-4000-8000-000000000001';
const future = '2099-10-01T18:00:00.000Z';
const past = '2000-10-01T18:00:00.000Z';
const model = new ExperienceDepartureModel();
const gate = { enforce: vi.fn(), allowance: vi.fn() };
const guideModel = new ExperienceGuideModel();
const reservations = new ExperienceReservationModel();
const service = new ExperienceDepartureService(
    { logger: serviceLogger },
    gate,
    model,
    guideModel,
    reservations
);

function row(startsAt: string, status: 'SCHEDULED' | 'FULL' | 'CANCELLED') {
    return {
        id: departureId,
        experienceId,
        startsAt: new Date(startsAt),
        status,
        capacity: null,
        notes: 'Private',
        guideId: null,
        manuallyFull: status === 'FULL',
        adminInfo: null,
        createdAt: new Date(past),
        updatedAt: new Date(past),
        createdById: actor.id,
        updatedById: actor.id,
        deletedAt: null,
        deletedById: null
    };
}

describe('Experience departure service', () => {
    const listing = vi.spyOn(experienceModel, 'findOne');
    const count = vi.spyOn(model, 'countForOwner');
    const create = vi.spyOn(model, 'create');
    const find = vi.spyOn(model, 'findOne');

    beforeEach(() => {
        vi.resetAllMocks();
        // Ownership query only uses presence of the matching listing.
        listing.mockResolvedValue({ id: experienceId, ownerId: actor.id } as NonNullable<
            Awaited<ReturnType<typeof listing>>
        >);
        vi.spyOn(model, 'lockOwner').mockResolvedValue(undefined);
        create.mockResolvedValue(row(future, 'SCHEDULED'));
        vi.spyOn(reservations, 'lockDeparture').mockResolvedValue(row(future, 'SCHEDULED'));
        vi.spyOn(reservations, 'tallies').mockResolvedValue(new Map());
        vi.spyOn(reservations, 'listRecords').mockResolvedValue([]);
        vi.spyOn(reservations, 'cancelLiveForDeparture').mockResolvedValue([]);
        vi.spyOn(reservations, 'moveDeadlines').mockResolvedValue(undefined);
    });

    it.each([
        [3, 4, ServiceErrorCode.ALREADY_EXISTS, undefined],
        [4, 4, undefined, 'FULL'],
        [null, 4, undefined, 'SCHEDULED']
    ])('sets capacity %s against %i confirmed seats', async (capacity, confirmed, code, status) => {
        find.mockResolvedValue(row(future, 'SCHEDULED'));
        vi.spyOn(reservations, 'tallies').mockResolvedValue(
            new Map([[departureId, { confirmed, pending: 0 }]])
        );
        const update = vi.spyOn(model, 'update').mockResolvedValue(row(future, 'SCHEDULED'));

        const result = await service.patchOwn({
            actor,
            experienceId,
            departureId,
            data: { capacity }
        });

        expect(result.error?.code).toBe(code);
        if (status) expect(update.mock.calls[0]?.[1]).toMatchObject({ status, capacity });
        else expect(update).not.toHaveBeenCalled();
    });

    it('cancels the live reservations when the departure is cancelled', async () => {
        find.mockResolvedValue(row(future, 'SCHEDULED'));
        vi.spyOn(model, 'update').mockResolvedValue(row(future, 'CANCELLED'));

        await service.patchOwn({ actor, experienceId, departureId, data: { status: 'CANCELLED' } });

        expect(reservations.cancelLiveForDeparture).toHaveBeenCalledWith(
            expect.objectContaining({ departureId, actorId: actor.id })
        );
    });

    it.each([
        ['ACT_AS_CONFIRMATION_REQUIRED', { status: 'CANCELLED' as const }, 1, true],
        ['ACCOUNT_UNCLAIMED', { startsAt: '2099-11-01T18:00:00.000Z' }, 1, true],
        ['ACT_AS_CONFIRMATION_REQUIRED', { notes: 'x' }, 1, false],
        ['ACT_AS_CONFIRMATION_REQUIRED', { status: 'CANCELLED' as const }, 0, false]
    ] as const)('under %s, patch %j with %i live reservations is refused: %s', async (notifyingRefusal, data, pending, refused) => {
        find.mockResolvedValue(row(future, 'SCHEDULED'));
        vi.spyOn(reservations, 'tallies').mockResolvedValue(
            pending ? new Map([[departureId, { confirmed: 0, pending }]]) : new Map()
        );
        const update = vi.spyOn(model, 'update').mockResolvedValue(row(future, 'SCHEDULED'));

        const result = await service.patchOwn({
            actor,
            experienceId,
            departureId,
            data,
            notifyingRefusal
        });

        expect(result.error?.reason).toBe(refused ? notifyingRefusal : undefined);
        expect(update).toHaveBeenCalledTimes(refused ? 0 : 1);
    });

    it('cancels for staff with the cascade and the reason, only with EXPERIENCE_EDIT_ALL', async () => {
        const staff = { ...actor, permissions: [PermissionEnum.EXPERIENCE_EDIT_ALL] };
        find.mockResolvedValue(row(future, 'SCHEDULED'));
        const update = vi.spyOn(model, 'update').mockResolvedValue(row(future, 'CANCELLED'));
        const cascade = vi.spyOn(reservations, 'cancelLiveForDeparture').mockResolvedValue(['r1']);
        vi.spyOn(reservations, 'listRecords').mockResolvedValue([]);
        const input = { experienceId, departureId, reason: 'Storm' };

        const refused = await service.cancelByStaff({ ...input, actor });
        const done = await service.cancelByStaff({ ...input, actor: staff });

        expect(refused.error?.code).toBe(ServiceErrorCode.FORBIDDEN);
        expect(done.error).toBeUndefined();
        expect(update).toHaveBeenCalledTimes(1);
        expect(cascade).toHaveBeenCalledWith(expect.objectContaining({ note: 'Storm' }));
    });

    it('keeps guest contact data out of the completion logs', async () => {
        const record = {
            reservation: {
                status: 'CONFIRMED',
                contactName: 'Guest Name',
                contactPhone: '+5493442999999',
                note: 'Guest note'
            }
        } as unknown as Awaited<ReturnType<typeof reservations.listRecords>>[number];
        const staff = { ...actor, permissions: [PermissionEnum.EXPERIENCE_EDIT_ALL] };
        const debug = vi.spyOn(serviceLogger, 'debug');
        find.mockResolvedValue(row(future, 'SCHEDULED'));
        vi.spyOn(model, 'update').mockResolvedValue(row(future, 'CANCELLED'));
        vi.spyOn(reservations, 'listRecords').mockResolvedValue([record]);

        const byStaff = await service.cancelByStaff({
            actor: staff,
            experienceId,
            departureId,
            reason: 'The listing was reported'
        });
        const byOwner = await service.patchOwn({
            actor,
            experienceId,
            departureId,
            data: { status: 'CANCELLED' }
        });

        expect(byStaff.data?.cancelled).toHaveLength(1);
        expect(byOwner.data?.notices?.cancelled).toHaveLength(1);
        const logged = JSON.stringify(debug.mock.calls);
        expect(logged).toContain('experienceDeparture.cancelByStaff');
        expect(logged).toContain('experienceDeparture.patchOwn');
        expect(logged).not.toMatch(/Guest Name|3442999999|Guest note/);
    });

    it.each([
        ['cancel', { status: 'CANCELLED' as const }],
        ['move', { startsAt: '2099-11-01T18:00:00.000Z' }],
        ['resize', { capacity: 20 }]
    ])('refuses to %s a departure that already started', async (_name, data) => {
        vi.spyOn(reservations, 'lockDeparture').mockResolvedValue(row(past, 'SCHEDULED'));
        find.mockResolvedValue(row(past, 'SCHEDULED'));
        const update = vi.spyOn(model, 'update');

        const result = await service.patchOwn({ actor, experienceId, departureId, data });

        expect(result.error?.reason).toBe('DEPARTURE_STARTED');
        expect(update).not.toHaveBeenCalled();
        expect(reservations.cancelLiveForDeparture).not.toHaveBeenCalled();
    });

    it('still edits the notes of a departure that already started', async () => {
        find.mockResolvedValue(row(past, 'SCHEDULED'));
        vi.spyOn(model, 'update').mockResolvedValue(row(past, 'SCHEDULED'));

        const result = await service.patchOwn({
            actor,
            experienceId,
            departureId,
            data: { notes: 'After the outing' }
        });

        expect(result.error).toBeUndefined();
    });

    it('refuses a staff cancellation of a departure that already started', async () => {
        find.mockResolvedValue(row(past, 'SCHEDULED'));
        const update = vi.spyOn(model, 'update');

        const result = await service.cancelByStaff({
            actor: { ...actor, permissions: [PermissionEnum.EXPERIENCE_EDIT_ALL] },
            experienceId,
            departureId,
            reason: 'The listing was reported'
        });

        expect(result.error?.reason).toBe('DEPARTURE_STARTED');
        expect(update).not.toHaveBeenCalled();
        expect(reservations.cancelLiveForDeparture).not.toHaveBeenCalled();
    });

    it('deletes a started departure that holds confirmed reservations without touching them', async () => {
        vi.spyOn(reservations, 'lockDeparture').mockResolvedValue(row(past, 'SCHEDULED'));
        vi.spyOn(reservations, 'tallies').mockResolvedValue(
            new Map([[departureId, { confirmed: 3, pending: 1 }]])
        );
        const remove = vi.spyOn(model, 'softDelete').mockResolvedValue(1);
        const touch = vi.spyOn(reservations, 'update');

        const result = await service.deleteOwn({ actor, experienceId, departureId });

        // No cancellation and no records returned: there is nothing to mail about.
        expect(result.data).toEqual({ deleted: true });
        expect(remove).toHaveBeenCalled();
        expect(reservations.cancelLiveForDeparture).not.toHaveBeenCalled();
        expect(touch).not.toHaveBeenCalled();
    });

    it('refuses deleting a departure that holds live reservations', async () => {
        find.mockResolvedValue(row(future, 'SCHEDULED'));
        vi.spyOn(reservations, 'tallies').mockResolvedValue(
            new Map([[departureId, { confirmed: 0, pending: 1 }]])
        );
        const remove = vi.spyOn(model, 'softDelete');

        const result = await service.deleteOwn({ actor, experienceId, departureId });

        expect(result.error?.reason).toBe('HAS_ACTIVE_RESERVATIONS');
        expect(remove).not.toHaveBeenCalled();
    });

    it('answers the same 404 for missing and foreign listings before checking the plan', async () => {
        listing.mockResolvedValue(null);
        const input = { actor, experienceId, data: { startsAt: future } };
        const result = await service.createOwn(input);
        expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        expect(listing).toHaveBeenCalledWith(
            { id: experienceId, ownerId: actor.id, deletedAt: null },
            expect.anything()
        );
        expect(gate.enforce).not.toHaveBeenCalled();
    });

    it('HOS-3195: refuses a departure dated on a past day with a validation error and writes nothing', async () => {
        const result = await service.createOwn({ actor, experienceId, data: { startsAt: past } });

        expect(result.error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        expect(JSON.stringify(result.error)).toContain('startsAt');
        expect(gate.enforce).not.toHaveBeenCalled();
        expect(create).not.toHaveBeenCalled();
    });

    it('propagates the entitlement refusal and does not write', async () => {
        gate.enforce.mockRejectedValue(
            new ServiceError(ServiceErrorCode.ENTITLEMENT_REQUIRED, 'Entitlement required')
        );
        const result = await service.createOwn({ actor, experienceId, data: { startsAt: future } });
        expect(result.error?.code).toBe(ServiceErrorCode.ENTITLEMENT_REQUIRED);
        expect(create).not.toHaveBeenCalled();
    });

    it.each([
        [4, 5, undefined],
        [5, 5, ServiceErrorCode.LIMIT_REACHED],
        [5, UNLIMITED_LIMIT_VALUE, undefined]
    ])('requests one additional slot with %i held and allowance %i', async (held, cap, expected) => {
        count.mockResolvedValue(held);
        gate.enforce.mockImplementation(async ({ count: requested }) => {
            if ((await requested()) > cap)
                throw new ServiceError(ServiceErrorCode.LIMIT_REACHED, 'Limit reached');
        });
        const result = await service.createOwn({ actor, experienceId, data: { startsAt: future } });
        expect(result.error?.code).toBe(expected);
        expect(create).toHaveBeenCalledTimes(expected ? 0 : 1);
    });

    it('rechecks the limit if an update adds a slot', async () => {
        find.mockResolvedValue(row(future, 'CANCELLED'));
        gate.enforce.mockRejectedValue(
            new ServiceError(ServiceErrorCode.LIMIT_REACHED, 'Limit reached')
        );
        const result = await service.patchOwn({
            actor,
            experienceId,
            departureId,
            data: { startsAt: future, status: 'FULL' }
        });
        expect(result.error?.code).toBe(ServiceErrorCode.LIMIT_REACHED);
    });

    it('publishes full departures without private notes and uses the listing owner’s allowance', async () => {
        gate.allowance.mockResolvedValue({ enabled: true, limit: 5 });
        const read = vi.spyOn(model, 'listUpcoming').mockResolvedValue([row(future, 'FULL')]);
        const result = await service.listUpcoming({
            actor: { ...actor, id: departureId },
            experienceId
        });
        expect(gate.allowance).toHaveBeenCalledWith({ userId: actor.id });
        expect(read).toHaveBeenCalledWith({
            experienceId,
            ownerId: actor.id,
            limit: 5,
            now: expect.any(Date)
        });
        expect(result.data?.items).toEqual([
            {
                id: departureId,
                bookable: false,
                startsAt: future,
                capacity: null,
                status: 'FULL',
                guide: null,
                remaining: null
            }
        ]);
    });

    it('answers 404 and writes nothing when the guide belongs to somebody else', async () => {
        // Arrange
        const find = vi.spyOn(guideModel, 'findOne').mockResolvedValue(null);

        // Act
        const result = await service.createOwn({
            actor,
            experienceId,
            data: { startsAt: future, guideId: departureId }
        });

        // Assert
        expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        expect(find).toHaveBeenCalledWith(
            { id: departureId, ownerId: actor.id, deletedAt: null },
            expect.anything()
        );
        expect(create).not.toHaveBeenCalled();
    });

    it('publishes the guide without its id', async () => {
        // Arrange
        gate.allowance.mockResolvedValue({ enabled: true, limit: null });
        vi.spyOn(model, 'listUpcoming').mockResolvedValue([
            { ...row(future, 'SCHEDULED'), guideId: departureId }
        ]);
        vi.spyOn(guideModel, 'listByIds').mockResolvedValue([
            { id: departureId, name: 'Ana', photoUrl: null, languages: ['es', 'en'] } as never
        ]);

        // Act
        const result = await service.listUpcoming({ actor, experienceId });

        // Assert
        expect(result.data?.items[0]?.guide).toEqual({
            name: 'Ana',
            photoUrl: null,
            languages: ['es', 'en']
        });
    });

    it.each([
        [2, 5, { created: 3, skippedByLimit: 5 }],
        [5, 5, { created: 0, skippedByLimit: 8 }],
        [2, UNLIMITED_LIMIT_VALUE, { created: 8, skippedByLimit: 0 }]
    ])('repeats 8 weeks holding %i under allowance %i', async (held, cap, expected) => {
        // Arrange
        find.mockResolvedValue(row(future, 'FULL'));
        count.mockResolvedValue(held);
        gate.allowance.mockResolvedValue({
            enabled: true,
            limit: cap === UNLIMITED_LIMIT_VALUE ? null : cap
        });
        vi.spyOn(model, 'listLiveStartTimes').mockResolvedValue([new Date(future)]);

        // Act
        const result = await service.repeatOwn({
            actor,
            experienceId,
            departureId,
            data: { until: '2099-11-26' }
        });

        // Assert
        expect(result.data).toEqual({ ...expected, skippedDuplicate: 0 });
        expect(create).toHaveBeenCalledTimes(expected.created);
    });

    it('does not repeat the departure of a listing that is not the caller’s', async () => {
        // Arrange
        listing.mockResolvedValue(null);

        // Act
        const result = await service.repeatOwn({
            actor,
            experienceId,
            departureId,
            data: { until: '2099-11-26' }
        });

        // Assert
        expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        expect(create).not.toHaveBeenCalled();
    });
});
