import {
    type ExperienceDepartureCreate,
    ExperienceDepartureCreateSchema,
    ExperienceDepartureDeleteSchema,
    ExperienceDepartureParamsSchema,
    ExperienceDepartureParentSchema,
    type ExperienceDeparturePatch,
    ExperienceDeparturePatchSchema,
    ExperienceDepartureSchema,
    OwnerExperienceDeparturesSchema
} from '@repo/schemas';
import { getActorFromContext } from '../../../utils/actor';
import { createProtectedRoute } from '../../../utils/route-factory';
import { departureResult, departureService, departureWriteResult } from '../departure-service';

/** Lists an owner's departures and quota. */
export const protectedListDeparturesRoute = createProtectedRoute({
    method: 'get',
    path: '/{experienceId}/departures',
    summary: 'List own experience departures',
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
    path: '/{experienceId}/departures',
    summary: 'Create experience departure',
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

/** Edits or cancels an owner departure. */
export const protectedPatchDepartureRoute = createProtectedRoute({
    method: 'patch',
    path: '/{experienceId}/departures/{departureId}',
    summary: 'Edit experience departure',
    tags: ['Experience'],
    requestParams: ExperienceDepartureParamsSchema.shape,
    requestBody: ExperienceDeparturePatchSchema,
    responseSchema: ExperienceDepartureSchema,
    handler: async (ctx, params, body) =>
        departureWriteResult({
            experienceId: params.experienceId as string,
            result: await departureService.patchOwn({
                actor: getActorFromContext(ctx),
                experienceId: params.experienceId as string,
                departureId: params.departureId as string,
                data: body as ExperienceDeparturePatch
            })
        })
});

/** Soft deletes an owner departure. */
export const protectedDeleteDepartureRoute = createProtectedRoute({
    method: 'delete',
    path: '/{experienceId}/departures/{departureId}',
    summary: 'Delete experience departure',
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
