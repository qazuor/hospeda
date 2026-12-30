/**
 * The conversion of listings into a complex or hotel, for the admin (HOS-55, U13.13):
 *
 * - `GET  /conversions` and `POST /conversions`
 * - `GET  /conversions/:conversionId`, with its listings, its plan and the proposal
 * - `PUT  /conversions/:conversionId/plan`
 * - `GET  /conversions/:conversionId/preview`
 * - `POST /conversions/:conversionId/send`, `/cancel` and `/apply`
 *
 * All of them need `ACCOMMODATION_CONVERT`, checked before anything is looked for. Mount them
 * BEFORE `/{id}`, or `conversions` is read as an id. Only creating one looks at the feature flag:
 * a conversion that is open goes on with it off.
 *
 * @module routes/accommodation/admin/conversions
 */
import { accommodationConversionModel, type SelectAccommodationConversion } from '@repo/db';
import {
    ACCOMMODATION_CONVERSION_OPEN_STATUSES,
    AccommodationConversionIdSchema,
    type ConversionAdmin,
    ConversionAdminCreateResultSchema,
    type ConversionAdminDetail,
    ConversionAdminDetailSchema,
    ConversionAdminFilterSchema,
    ConversionAdminListItemSchema,
    ConversionAdminSchema,
    ConversionPreviewResultSchema,
    PermissionEnum,
    RequestConversionInputSchema,
    SaveConversionPlanInputSchema
} from '@repo/schemas';
import { type Actor, readConversionForStaff } from '@repo/service-core';
import { ServiceError } from '@repo/service-core/types';
import { applyConversionFromRoute } from '../../../services/accommodation-conversion/apply-conversion';
import { conversionService } from '../../../services/accommodation-conversion/conversion.service';
import { getActorFromContext } from '../../../utils/actor';
import { createRouter } from '../../../utils/create-app';
import { extractPaginationParams, getPaginationResponse } from '../../../utils/pagination';
import { createAdminListRoute, createAdminRoute } from '../../../utils/route-factory';

const requiredPermissions = [PermissionEnum.ACCOMMODATION_CONVERT];
const tags = ['Accommodations'];
const requestParams = { conversionId: AccommodationConversionIdSchema };
const audited = (action: string) => ({
    entity: 'accommodation-conversions',
    action,
    targetParam: 'conversionId'
});

/** Answers a conversion after a move: neither the plan nor the copy of the listings. */
function toAdminConversion(conversion: SelectAccommodationConversion): ConversionAdmin {
    return {
        id: conversion.id,
        kind: conversion.kind,
        status: conversion.status,
        ownerId: conversion.ownerId,
        targetAccommodationId: conversion.targetAccommodationId,
        targetFamily: conversion.targetFamily,
        note: conversion.note,
        planHash: conversion.planHash,
        preparedById: conversion.preparedById,
        preparedAt: conversion.preparedAt,
        acceptedAt: conversion.acceptedAt,
        appliedById: conversion.appliedById,
        appliedAt: conversion.appliedAt,
        createdById: conversion.createdById,
        createdAt: conversion.createdAt,
        updatedAt: conversion.updatedAt
    };
}

/** The plan to start from, or `null` when the listings do not allow one now. */
async function readProposal(input: { readonly actor: Actor; readonly conversionId: string }) {
    try {
        return await conversionService.propose(input);
    } catch (error) {
        if (error instanceof ServiceError) return null;
        throw error;
    }
}

const listRoute = createAdminListRoute({
    method: 'get',
    path: '/conversions',
    summary: 'List the conversions of listings into complexes or hotels (admin)',
    description:
        'The newest first, with the listing that stays, its owner and how many listings take ' +
        'part. `status` leaves only the ones with that status.',
    tags,
    requiredPermissions,
    requestQuery: ConversionAdminFilterSchema.shape,
    responseSchema: ConversionAdminListItemSchema,
    handler: async (_ctx, _params, _body, query) => {
        const { page, pageSize } = extractPaginationParams(query);
        const { status } = ConversionAdminFilterSchema.parse(query ?? {});
        const { items, total } = await accommodationConversionModel.listPage({
            status,
            page,
            pageSize
        });
        return { items, pagination: getPaginationResponse(total, { page, pageSize }) };
    }
});

const createConversionRoute = createAdminRoute({
    method: 'post',
    path: '/conversions',
    summary: 'Open a conversion (admin)',
    description:
        'Opens the conversion of one listing (`CONVERT`) or the merge of several of one owner ' +
        '(`MERGE`). No listing changes. The same request while it is open answers 200 with it. ' +
        'Listings that cannot take part answer 422 CONVERSION_SOURCES_INVALID, and 422 ' +
        'FAMILY_NOT_AVAILABLE while the feature is off.',
    tags,
    requiredPermissions,
    audit: { entity: 'accommodation-conversions', action: 'create' },
    requestBody: RequestConversionInputSchema,
    responseSchema: ConversionAdminCreateResultSchema,
    successStatusCode: (result) =>
        (result as { alreadyExisted: boolean }).alreadyExisted ? 200 : 201,
    handler: async (ctx, _params, body) => {
        const { conversion, alreadyExisted } = await conversionService.requestConversion({
            actor: getActorFromContext(ctx),
            input: body
        });
        return { ...toAdminConversion(conversion), alreadyExisted };
    }
});

const detailRoute = createAdminRoute({
    method: 'get',
    path: '/conversions/{conversionId}',
    summary: 'Get a conversion (admin)',
    description:
        'The conversion with its listings, the saved plan and, while it is open, the proposal to ' +
        'start from. The proposal is null when the listings do not allow one.',
    tags,
    requiredPermissions,
    requestParams,
    responseSchema: ConversionAdminDetailSchema,
    handler: async (ctx, params): Promise<ConversionAdminDetail> => {
        const input = {
            actor: getActorFromContext(ctx),
            conversionId: params.conversionId as string
        };
        const { conversion, listings } = await readConversionForStaff(input);
        const isOpen = (ACCOMMODATION_CONVERSION_OPEN_STATUSES as readonly string[]).includes(
            conversion.status
        );
        return {
            ...toAdminConversion(conversion),
            listings: listings.map((listing) => ({
                ...listing,
                isTarget: listing.id === conversion.targetAccommodationId
            })),
            plan: conversion.plan,
            proposal: isOpen ? await readProposal(input) : null,
            result: conversion.result
        };
    }
});

const savePlanRoute = createAdminRoute({
    method: 'put',
    path: '/conversions/{conversionId}/plan',
    summary: 'Save the plan of a conversion (admin)',
    description:
        'Saves the plan and leaves the conversion PREPARED. Over one that was sent or accepted, ' +
        'the owner has to accept again. The hash is computed here: a request with one answers 400.',
    tags,
    requiredPermissions,
    audit: audited('save-plan'),
    requestParams,
    requestBody: SaveConversionPlanInputSchema,
    responseSchema: ConversionAdminSchema,
    handler: async (ctx, params, body) =>
        toAdminConversion(
            await conversionService.savePlan({
                actor: getActorFromContext(ctx),
                conversionId: params.conversionId as string,
                input: body
            })
        )
});

const previewRoute = createAdminRoute({
    method: 'get',
    path: '/conversions/{conversionId}/preview',
    summary: 'Preview the saved plan of a conversion (admin)',
    description:
        'What the saved plan would do with the listings and the plan of the owner as they are ' +
        'now, and what stops it. Writes nothing. 409 CONVERSION_STALE when no saved plan fits.',
    tags,
    requiredPermissions,
    requestParams,
    responseSchema: ConversionPreviewResultSchema,
    handler: async (ctx, params) =>
        conversionService.preview({
            actor: getActorFromContext(ctx),
            conversionId: params.conversionId as string
        })
});

const sendRoute = createAdminRoute({
    method: 'post',
    path: '/conversions/{conversionId}/send',
    summary: 'Send a conversion to its owner (admin)',
    description:
        'Leaves it waiting for the owner. Refused while something stops it: 422 ' +
        'CONVERSION_ADDRESS_MISMATCH, CONVERSION_CURRENCY_MISMATCH or CONVERSION_SOURCES_INVALID.',
    tags,
    requiredPermissions,
    audit: audited('send'),
    requestParams,
    responseSchema: ConversionAdminSchema,
    successStatusCode: 200,
    handler: async (ctx, params) =>
        toAdminConversion(
            await conversionService.send({
                actor: getActorFromContext(ctx),
                conversionId: params.conversionId as string
            })
        )
});

const cancelRoute = createAdminRoute({
    method: 'post',
    path: '/conversions/{conversionId}/cancel',
    summary: 'Cancel a conversion (admin)',
    description: 'Closes an open conversion and frees its listings, which do not change.',
    tags,
    requiredPermissions,
    audit: audited('cancel'),
    requestParams,
    responseSchema: ConversionAdminSchema,
    successStatusCode: 200,
    handler: async (ctx, params) =>
        toAdminConversion(
            await conversionService.cancel({
                actor: getActorFromContext(ctx),
                conversionId: params.conversionId as string
            })
        )
});

const applyRoute = createAdminRoute({
    method: 'post',
    path: '/conversions/{conversionId}/apply',
    summary: 'Apply an accepted conversion (admin)',
    description:
        'Converts the listings, all or nothing. 409 CONVERSION_NOT_ACCEPTED, CONVERSION_STALE, ' +
        'CONVERSION_PLAN_REQUIRED or CONVERSION_ALREADY_APPLIED. 503 with the reason ' +
        'CONVERSION_APPLY_BUSY when other changes kept getting in the way: nothing changed and it ' +
        'can be repeated.',
    tags,
    requiredPermissions,
    audit: audited('apply'),
    requestParams,
    responseSchema: ConversionAdminSchema,
    successStatusCode: 200,
    handler: async (ctx, params) =>
        toAdminConversion(
            await applyConversionFromRoute({
                actor: getActorFromContext(ctx),
                conversionId: params.conversionId as string
            })
        )
});

const app = createRouter();
for (const route of [
    listRoute,
    createConversionRoute,
    detailRoute,
    savePlanRoute,
    previewRoute,
    sendRoute,
    cancelRoute,
    applyRoute
]) {
    app.route('/', route);
}

export { app as adminAccommodationConversionRoutes };
