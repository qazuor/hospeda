/**
 * Staff view and cancellation of experience departures (HOS-1040). There is no
 * way to create one from here.
 *
 * @module routes/experience/admin/departures
 */

import {
    AdminExperienceDepartureCancelResultSchema,
    AdminExperienceDepartureCancelSchema,
    AdminExperienceDeparturesSchema,
    AdminExperienceReservationFiltersSchema,
    AdminExperienceReservationSchema,
    type ExperienceReservationStatus,
    PermissionEnum
} from '@repo/schemas';
import { ExperienceReservationService } from '@repo/service-core';
import type { Context } from 'hono';
import { z } from 'zod';
import {
    notifyExperienceReservation,
    notifyOwnerStaffCancellation
} from '../../../lib/experience-reservation-notifications';
import { unwrapReservationResult } from '../../../lib/venue-reservation-http';
import { getActorFromContext } from '../../../utils/actor';
import { extractPaginationParams, getPaginationResponse } from '../../../utils/pagination';
import { createAdminListRoute, createAdminRoute } from '../../../utils/route-factory';
import { departureResult, departureService, departureWriteResult } from '../departure-service';

let reservationInstance: ExperienceReservationService | undefined;

/** Built on first use, so importing the route constructs no model. */
function reservationService(): ExperienceReservationService {
    reservationInstance ??= new ExperienceReservationService();
    return reservationInstance;
}

const idSchema = z.string().uuid({ message: 'zodError.common.id.invalidUuid' });

/** GET /{id}/departures */
export const adminListExperienceDeparturesRoute = createAdminRoute({
    method: 'get',
    path: '/{id}/departures',
    summary: 'List the departures of an experience (admin)',
    description:
        'Every departure, cancelled and past included, with its guide and seat counts. Requires EXPERIENCE_VIEW_ALL.',
    tags: ['Experience'],
    requiredPermissions: [PermissionEnum.EXPERIENCE_VIEW_ALL],
    requestParams: { id: idSchema },
    responseSchema: AdminExperienceDeparturesSchema,
    handler: async (ctx: Context, params: Record<string, unknown>) =>
        departureResult(
            await departureService.listForAdmin({
                actor: getActorFromContext(ctx),
                experienceId: params.id as string
            })
        )
});

/** GET /{id}/reservations */
export const adminListExperienceReservationsRoute = createAdminListRoute({
    method: 'get',
    path: '/{id}/reservations',
    summary: 'List the departure reservations of an experience (admin)',
    description:
        'Paginated, filterable by departureId and status. No phone or note. Requires EXPERIENCE_VIEW_ALL.',
    tags: ['Experience', 'Experience Reservations'],
    requiredPermissions: [PermissionEnum.EXPERIENCE_VIEW_ALL],
    requestParams: { id: idSchema },
    requestQuery: AdminExperienceReservationFiltersSchema.shape,
    responseSchema: AdminExperienceReservationSchema,
    handler: async (ctx, params, _body, query) => {
        const { page, pageSize } = extractPaginationParams(query || {});
        const { items, total } = unwrapReservationResult({
            result: await reservationService().listForAdmin({
                actor: getActorFromContext(ctx),
                experienceId: params.id as string,
                departureId: query?.departureId as string | undefined,
                status: query?.status as ExperienceReservationStatus | undefined,
                page,
                pageSize
            })
        });
        return { items, pagination: getPaginationResponse(total, { page, pageSize }) };
    }
});

/** POST /{id}/departures/{departureId}/cancel */
export const adminCancelExperienceDepartureRoute = createAdminRoute({
    method: 'post',
    successStatusCode: 200,
    path: '/{id}/departures/{departureId}/cancel',
    summary: 'Cancel an experience departure (admin)',
    description:
        'Cancels the departure and its live reservations, and mails the travellers and the owner with the reason. 409 INVALID_TRANSITION when already cancelled. Requires EXPERIENCE_EDIT_ALL.',
    tags: ['Experience'],
    requiredPermissions: [PermissionEnum.EXPERIENCE_EDIT_ALL],
    requestParams: { id: idSchema, departureId: idSchema },
    requestBody: AdminExperienceDepartureCancelSchema,
    responseSchema: AdminExperienceDepartureCancelResultSchema,
    handler: async (
        ctx: Context,
        params: Record<string, unknown>,
        body: Record<string, unknown>
    ) => {
        const experienceId = params.id as string;
        const { reason } = AdminExperienceDepartureCancelSchema.parse(body);
        const { experience, startsAt, cancelled } = departureWriteResult({
            experienceId,
            result: await departureService.cancelByStaff({
                actor: getActorFromContext(ctx),
                experienceId,
                departureId: params.departureId as string,
                reason
            })
        });
        // Committed: the notifiers swallow their own errors.
        for (const record of cancelled) {
            await notifyExperienceReservation({ kind: 'cancelledByStaff', record });
        }
        await notifyOwnerStaffCancellation({
            experience,
            startsAt,
            partySize: cancelled.reduce((sum, { reservation }) => sum + reservation.partySize, 0),
            reason
        });
        return { cancelledReservations: cancelled.length };
    }
});
