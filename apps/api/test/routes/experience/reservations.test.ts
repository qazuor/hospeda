import { ServiceErrorCode } from '@repo/schemas';
import { ExperienceReservationService } from '@repo/service-core';
import type { Context } from 'hono';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    handleListExperienceReservations,
    handleOwnerExperienceReservationAction
} from '../../../src/routes/experience/protected/reservations';
import {
    handleRequestExperienceReservation,
    protectedCancelMyExperienceReservationRoute
} from '../../../src/routes/experience-reservation/protected/guest';
import type { AppBindings } from '../../../src/types';

const { scheduleRevalidation, notify } = vi.hoisted(() => ({
    scheduleRevalidation: vi.fn(),
    notify: vi.fn()
}));
vi.mock('@repo/service-core', async (original) => ({
    ...(await original<typeof import('@repo/service-core')>()),
    getRevalidationService: () => ({ scheduleRevalidation })
}));
vi.mock('../../../src/lib/experience-reservation-notifications', () => ({
    notifyExperienceReservation: notify
}));

const actor = {
    id: '11000000-0000-4000-8000-000000000001',
    roles: [],
    permissions: [],
    emailVerified: true
};
const experienceId = '12000000-0000-4000-8000-000000000001';
const reservationId = '14000000-0000-4000-8000-000000000001';
const params = { experienceId, reservationId };
const ctx = { get: () => actor } as unknown as Context;
const foreign = {
    error: { code: ServiceErrorCode.NOT_FOUND, message: 'Reservation not found' }
};

describe('departure reservation routes', () => {
    beforeEach(() => {
        vi.restoreAllMocks();
        scheduleRevalidation.mockClear();
        notify.mockClear();
    });

    it('answers 404 when cancelling a reservation of somebody else', async () => {
        // Arrange
        vi.spyOn(ExperienceReservationService.prototype, 'cancelByGuest').mockResolvedValue(
            foreign
        );
        const app = new Hono<AppBindings>();
        app.use(async (context, next) => {
            context.set('actor', actor);
            await next();
        });
        app.route('/', protectedCancelMyExperienceReservationRoute);

        // Act
        const response = await app.request(`/${reservationId}/cancel`, { method: 'POST' });

        // Assert
        expect(response.status).toBe(404);
        expect(notify).not.toHaveBeenCalled();
    });

    it('refuses a request on a departure that is not public with NOT_FOUND', async () => {
        vi.spyOn(ExperienceReservationService.prototype, 'request').mockResolvedValue(foreign);

        const call = handleRequestExperienceReservation(ctx, {});

        await expect(call).rejects.toMatchObject({ code: ServiceErrorCode.NOT_FOUND });
        expect(notify).not.toHaveBeenCalled();
    });

    it.each([
        'ACCEPT',
        'REJECT',
        'CANCEL_BY_OWNER'
    ] as const)('keeps NOT_FOUND for %s on a foreign reservation, with no mail or purge', async (action) => {
        vi.spyOn(ExperienceReservationService.prototype, 'decide').mockResolvedValue(foreign);

        const call = handleOwnerExperienceReservationAction({ ctx, params, action });

        await expect(call).rejects.toMatchObject({ code: ServiceErrorCode.NOT_FOUND });
        expect(notify).not.toHaveBeenCalled();
        expect(scheduleRevalidation).not.toHaveBeenCalled();
    });

    it('keeps NOT_FOUND when listing a foreign experience', async () => {
        vi.spyOn(ExperienceReservationService.prototype, 'listForOwner').mockResolvedValue(foreign);

        const call = handleListExperienceReservations(ctx, params);

        await expect(call).rejects.toMatchObject({ code: ServiceErrorCode.NOT_FOUND });
    });

    it('mails the traveller and purges the experience after a confirmation', async () => {
        const record = { experience: { id: experienceId }, reservation: { id: reservationId } };
        vi.spyOn(ExperienceReservationService.prototype, 'decide').mockResolvedValue({
            data: { record, ownerView: {}, guestView: {}, releasedSeats: true }
        } as unknown as Awaited<ReturnType<ExperienceReservationService['decide']>>);

        await handleOwnerExperienceReservationAction({ ctx, params, action: 'ACCEPT' });

        expect(notify).toHaveBeenCalledWith({ kind: 'confirmed', record });
        expect(scheduleRevalidation).toHaveBeenCalledTimes(1);
    });
});
