import { PermissionEnum, ServiceErrorCode } from '@repo/schemas';
import { ExperienceReservationService, type ServiceOutput } from '@repo/service-core';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createErrorHandler } from '../../../src/middlewares/response';
import type { AppBindings } from '../../../src/types';

const { notifyTraveller, notifyOwner } = vi.hoisted(() => ({
    notifyTraveller: vi.fn(),
    notifyOwner: vi.fn()
}));
// The global stub swaps ServiceError, which the HTTP error mapping would not recognise.
vi.unmock('@repo/service-core');
vi.mock('../../../src/lib/experience-reservation-notifications', () => ({
    notifyExperienceReservation: notifyTraveller,
    notifyOwnerStaffCancellation: notifyOwner
}));

import {
    adminCancelExperienceDepartureRoute,
    adminListExperienceDeparturesRoute,
    adminListExperienceReservationsRoute
} from '../../../src/routes/experience/admin/departures';
import { departureService } from '../../../src/routes/experience/departure-service';

const experienceId = '00000000-0000-4000-8000-000000000001';
const departureId = '00000000-0000-4000-8000-000000000002';
const staff = {
    id: '00000000-0000-4000-8000-000000000003',
    roles: ['ADMIN'],
    permissions: [
        PermissionEnum.ACCESS_PANEL_ADMIN,
        PermissionEnum.ACCESS_API_ADMIN,
        PermissionEnum.EXPERIENCE_VIEW_ALL,
        PermissionEnum.EXPERIENCE_EDIT_ALL
    ]
} as unknown as AppBindings['Variables']['actor'];

const call = ({
    route,
    path,
    actor = staff,
    body
}: {
    route: typeof adminCancelExperienceDepartureRoute;
    path: string;
    actor?: AppBindings['Variables']['actor'];
    body?: unknown;
}) => {
    const app = new Hono<AppBindings>();
    app.onError(createErrorHandler());
    app.use(async (ctx, next) => {
        ctx.set('actor', actor);
        await next();
    });
    app.route('/', route);
    return app.request(
        `/${experienceId}${path}`,
        body
            ? {
                  method: 'POST',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify(body)
              }
            : undefined
    );
};

const missing = {
    error: { code: ServiceErrorCode.NOT_FOUND, message: 'experience not found' }
} as ServiceOutput<never>;

beforeEach(() => vi.clearAllMocks());

describe('admin experience departures', () => {
    it.each([
        [adminListExperienceDeparturesRoute, '/departures', undefined],
        [adminListExperienceReservationsRoute, '/reservations', undefined],
        [adminCancelExperienceDepartureRoute, `/departures/${departureId}/cancel`, { reason: 'x' }]
    ])('answers 403 to staff without the permission on %#', async (route, path, body) => {
        const response = await call({
            route: route as typeof adminCancelExperienceDepartureRoute,
            path,
            body,
            actor: {
                ...staff,
                permissions: [PermissionEnum.ACCESS_PANEL_ADMIN, PermissionEnum.ACCESS_API_ADMIN]
            }
        });

        expect(response.status).toBe(403);
    });

    it('answers 404 on the three routes for an experience that does not exist', async () => {
        vi.spyOn(departureService, 'listForAdmin').mockResolvedValue(missing);
        vi.spyOn(departureService, 'cancelByStaff').mockResolvedValue(missing);
        vi.spyOn(ExperienceReservationService.prototype, 'listForAdmin').mockResolvedValue(missing);

        const statuses = [
            await call({ route: adminListExperienceDeparturesRoute, path: '/departures' }),
            await call({ route: adminListExperienceReservationsRoute, path: '/reservations' }),
            await call({
                route: adminCancelExperienceDepartureRoute,
                path: `/departures/${departureId}/cancel`,
                body: { reason: 'Storm' }
            })
        ].map((response) => response.status);

        expect(statuses).toEqual([404, 404, 404]);
        expect(notifyOwner).not.toHaveBeenCalled();
    });

    it('refuses a cancellation without a reason', async () => {
        const cancel = vi.spyOn(departureService, 'cancelByStaff');

        const response = await call({
            route: adminCancelExperienceDepartureRoute,
            path: `/departures/${departureId}/cancel`,
            body: { reason: '  ' }
        });

        expect(response.status).toBe(400);
        expect(cancel).not.toHaveBeenCalled();
    });

    it('mails every traveller and the owner once, with the reason', async () => {
        const records = [{ reservation: { partySize: 2 } }, { reservation: { partySize: 3 } }];
        const experience = { id: experienceId, name: 'Outing', ownerId: staff.id };
        const startsAt = new Date('2099-01-01T12:00:00Z');
        vi.spyOn(departureService, 'cancelByStaff').mockResolvedValue({
            data: { experience, startsAt, cancelled: records as never }
        });

        const response = await call({
            route: adminCancelExperienceDepartureRoute,
            path: `/departures/${departureId}/cancel`,
            body: { reason: 'Storm' }
        });

        expect(response.status).toBe(200);
        expect(notifyTraveller).toHaveBeenCalledTimes(2);
        expect(notifyOwner).toHaveBeenCalledExactlyOnceWith({
            experience,
            startsAt,
            partySize: 5,
            reason: 'Storm'
        });
    });
});
