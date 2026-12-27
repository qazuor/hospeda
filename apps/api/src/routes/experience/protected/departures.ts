import {
    type ExperienceDepartureCreate,
    ExperienceDepartureCreateSchema,
    ExperienceDepartureDeleteSchema,
    ExperienceDepartureParamsSchema,
    ExperienceDepartureParentSchema,
    type ExperienceDeparturePatch,
    ExperienceDeparturePatchSchema,
    type ExperienceDepartureRepeat,
    ExperienceDepartureRepeatResultSchema,
    ExperienceDepartureRepeatSchema,
    ExperienceDepartureSchema,
    OwnerExperienceDeparturesSchema
} from '@repo/schemas';
import type { NotifyingEditRefusal } from '@repo/service-core';
import type { Context } from 'hono';
import { notifyExperienceReservation } from '../../../lib/experience-reservation-notifications';
import { ACT_AS_CONFIRM_HEADER } from '../../../middlewares/act-as-guard';
import { getActorFromContext } from '../../../utils/actor';
import { createProtectedRoute } from '../../../utils/route-factory';
import { departureResult, departureService, departureWriteResult } from '../departure-service';

/** Lists an owner's departures and quota. */
export const protectedListDeparturesRoute = createProtectedRoute({
    method: 'get',
    path: '/{experienceId}/departures',
    summary: 'List own experience departures',
    description:
        'Lists the scheduled departures of an experience the caller owns, with the departure limit of the plan and whether the capability is enabled. Owner-only; a listing owned by somebody else answers 404.',
    tags: ['Experience'],
    emailUnverifiedOperation: 'READ_OWN',
    requestParams: ExperienceDepartureParentSchema.shape,
    responseSchema: OwnerExperienceDeparturesSchema,
    handler: async (ctx, params) =>
        departureResult(
            await departureService.listOwn({
                actor: getActorFromContext(ctx),
                experienceId: params.experienceId as string
            })
        )
});

/** Creates an owner departure. */
export const protectedCreateDepartureRoute = createProtectedRoute({
    method: 'post',
    actAs: 'ALLOW',
    path: '/{experienceId}/departures',
    summary: 'Create experience departure',
    description:
        'Creates a scheduled departure on an experience the caller owns. Requires the manage_experience_departures entitlement and room under max_experience_departures; purges the public page cache on success.',
    tags: ['Experience'],
    requestParams: ExperienceDepartureParentSchema.shape,
    requestBody: ExperienceDepartureCreateSchema,
    responseSchema: ExperienceDepartureSchema,
    handler: async (ctx, params, body) =>
        departureWriteResult({
            experienceId: params.experienceId as string,
            result: await departureService.createOwn({
                actor: getActorFromContext(ctx),
                experienceId: params.experienceId as string,
                data: body as ExperienceDepartureCreate
            })
        })
});

/** What a CONFIRM route would answer this caller, if it is acting as a customer. */
function notifyingEditRefusal(ctx: Context): NotifyingEditRefusal | undefined {
    const access = ctx.get('actAs');
    if (!access) return undefined;
    if (access.unclaimed) return 'ACCOUNT_UNCLAIMED';
    return ctx.req.header(ACT_AS_CONFIRM_HEADER) === 'true'
        ? undefined
        : 'ACT_AS_CONFIRMATION_REQUIRED';
}

/** Edits or cancels an owner departure. */
export const protectedPatchDepartureRoute = createProtectedRoute({
    method: 'patch',
    actAs: 'ALLOW',
    path: '/{experienceId}/departures/{departureId}',
    summary: 'Edit experience departure',
    description:
        'Edits a departure of an experience the caller owns (date, capacity, status, notes). Cancelling stays available without the entitlement; re-activating needs it and room under the limit.',
    tags: ['Experience'],
    requestParams: ExperienceDepartureParamsSchema.shape,
    requestBody: ExperienceDeparturePatchSchema,
    responseSchema: ExperienceDepartureSchema,
    handler: async (ctx, params, body) => {
        const { notices, ...departure } = departureWriteResult({
            experienceId: params.experienceId as string,
            result: await departureService.patchOwn({
                actor: getActorFromContext(ctx),
                experienceId: params.experienceId as string,
                departureId: params.departureId as string,
                data: body as ExperienceDeparturePatch,
                // HOS-354: the route stays ALLOW for harmless edits; one that reaches
                // travellers gets the CONFIRM class from inside the transaction.
                notifyingRefusal: notifyingEditRefusal(ctx)
            })
        });
        // Committed: the notifiers swallow their own errors.
        for (const record of notices?.cancelled ?? []) {
            await notifyExperienceReservation({ kind: 'cancelledByOwner', record });
        }
        for (const record of notices?.rescheduled ?? []) {
            await notifyExperienceReservation({ kind: 'rescheduled', record });
        }
        return departure;
    }
});

/** Copies a departure weekly up to a date. */
export const protectedRepeatDepartureRoute = createProtectedRoute({
    method: 'post',
    actAs: 'ALLOW',
    path: '/{experienceId}/departures/{departureId}/repeat',
    summary: 'Repeat an experience departure weekly',
    description:
        'Creates one copy every 7 days up to the given date (at most 52), under max_experience_departures, and reports how many were skipped by the limit or already existed. Requires manage_experience_departures.',
    tags: ['Experience'],
    requestParams: ExperienceDepartureParamsSchema.shape,
    requestBody: ExperienceDepartureRepeatSchema,
    responseSchema: ExperienceDepartureRepeatResultSchema,
    successStatusCode: 200,
    handler: async (ctx, params, body) =>
        departureWriteResult({
            experienceId: params.experienceId as string,
            result: await departureService.repeatOwn({
                actor: getActorFromContext(ctx),
                experienceId: params.experienceId as string,
                departureId: params.departureId as string,
                data: body as ExperienceDepartureRepeat
            })
        })
});

/** Soft deletes an owner departure. */
export const protectedDeleteDepartureRoute = createProtectedRoute({
    method: 'delete',
    actAs: 'ALLOW',
    path: '/{experienceId}/departures/{departureId}',
    summary: 'Delete experience departure',
    description:
        'Soft-deletes a departure of an experience the caller owns. Always allowed to the owner: putting away what was loaded is never a paid capability. Purges the public page cache.',
    tags: ['Experience'],
    requestParams: ExperienceDepartureParamsSchema.shape,
    responseSchema: ExperienceDepartureDeleteSchema,
    handler: async (ctx, params) =>
        departureWriteResult({
            experienceId: params.experienceId as string,
            result: await departureService.deleteOwn({
                actor: getActorFromContext(ctx),
                experienceId: params.experienceId as string,
                departureId: params.departureId as string
            })
        })
});
