/**
 * The conversion of an own listing into a complex or hotel, for its owner (HOS-55, U13.13):
 *
 * - `POST /:id/conversion-requests`
 * - `GET  /:id/conversion`
 * - `POST /:id/conversion/:conversionId/accept` and `/decline`
 *
 * They are only for the owner: a listing or a conversion of somebody else is a 404, also for staff,
 * who have their own routes. None needs a plan (`READ_OWN`): applying it is what asks for one. The
 * answer never says who prepared the conversion, nor carries its notes.
 *
 * @module routes/accommodation/protected/units/conversion
 */
import type { SelectAccommodationConversion } from '@repo/db';
import {
    type AcceptConversionBody,
    AcceptConversionBodySchema,
    AccommodationConversionIdSchema,
    AccommodationIdSchema,
    type OwnerConversion,
    OwnerConversionDetailSchema,
    type OwnerConversionRequestBody,
    OwnerConversionRequestBodySchema,
    OwnerConversionRequestResultSchema,
    OwnerConversionSchema,
    ServiceErrorCode,
    VerticalEnum
} from '@repo/schemas';
import {
    type Actor,
    assertOwnConversion,
    type ConversionPreviewResult,
    findOwnOpenConversion,
    readOwnListing
} from '@repo/service-core';
import { ServiceError } from '@repo/service-core/types';
import { conversionService } from '../../../../services/accommodation-conversion/conversion.service';
import { getActorFromContext } from '../../../../utils/actor';
import { createProtectedRoute } from '../../../../utils/route-factory';

const tags = ['Accommodations'];
const listingAccess = {
    vertical: VerticalEnum.ACCOMMODATION,
    operation: 'READ_OWN',
    idParam: 'id'
} as const;
const conversionParams = {
    id: AccommodationIdSchema,
    conversionId: AccommodationConversionIdSchema
};

/** Answers a conversion with only what its owner may know. */
function toOwnerConversion(conversion: SelectAccommodationConversion): OwnerConversion {
    return {
        id: conversion.id,
        kind: conversion.kind,
        status: conversion.status,
        targetAccommodationId: conversion.targetAccommodationId,
        targetFamily: conversion.targetFamily,
        acceptedAt: conversion.acceptedAt,
        createdAt: conversion.createdAt
    };
}

/** Why there may be no preview: the listings changed, or the admin took the plan back. */
const NO_PREVIEW_CODES: readonly string[] = [
    ServiceErrorCode.CONVERSION_STALE,
    ServiceErrorCode.CONVERSION_SOURCES_INVALID,
    ServiceErrorCode.NOT_FOUND
];

/**
 * The preview the owner may see, or nothing. One of listings that changed after it was sent is not
 * shown: its hash is not the one that was sent, so accepting it would be refused.
 */
async function readOwnerPreview(
    actor: Actor,
    { id, status, planHash }: SelectAccommodationConversion
): Promise<ConversionPreviewResult | { readonly preview: null; readonly planHash: null }> {
    const none = { preview: null, planHash: null };
    if (status !== 'SENT' && status !== 'ACCEPTED') return none;
    try {
        const current = await conversionService.preview({ actor, conversionId: id });
        return current.planHash === planHash ? current : none;
    } catch (error) {
        if (error instanceof ServiceError && NO_PREVIEW_CODES.includes(error.code)) return none;
        throw error;
    }
}

/** Asks for the conversion of an own listing. */
export const protectedRequestConversionRoute = createProtectedRoute({
    method: 'post',
    actAs: 'ALLOW',
    path: '/{id}/conversion-requests',
    listingAccess,
    summary: 'Ask to convert an own listing into a complex or hotel',
    description:
        'The listing of the path stays, and the ones of `sourceIds` would join it. No listing ' +
        'changes: the team prepares it and the owner accepts it. The same request while it is ' +
        'open answers 200 with it. 422 CONVERSION_SOURCES_INVALID when a listing cannot take ' +
        'part, and 422 FAMILY_NOT_AVAILABLE while the feature is off.',
    tags,
    requestParams: { id: AccommodationIdSchema },
    requestBody: OwnerConversionRequestBodySchema,
    responseSchema: OwnerConversionRequestResultSchema,
    successStatusCode: (result) =>
        (result as { alreadyExisted: boolean }).alreadyExisted ? 200 : 201,
    handler: async (ctx, params, body) => {
        const actor = getActorFromContext(ctx);
        const { sourceIds, targetFamily, note } = body as OwnerConversionRequestBody;
        const target = await readOwnListing({ actor, accommodationId: params.id as string });
        const { conversion, alreadyExisted } = await conversionService.requestConversion({
            actor,
            input: {
                kind: sourceIds.length > 0 ? 'MERGE' : 'CONVERT',
                targetId: target.id,
                sourceIds,
                targetFamily:
                    targetFamily ?? (target.family === 'SINGLE' ? 'COMPLEX' : target.family),
                note: note ?? null
            }
        });
        return { ...toOwnerConversion(conversion), alreadyExisted };
    }
});

/** Reads the open conversion of an own listing. */
export const protectedGetConversionRoute = createProtectedRoute({
    method: 'get',
    emailUnverifiedOperation: 'READ_OWN',
    path: '/{id}/conversion',
    listingAccess,
    summary: 'Get the open conversion of an own listing',
    description:
        'The open conversion the listing takes part in, or null. Once it was sent it carries the ' +
        'preview and the hash to accept. Both are null before that, and once a listing changed in ' +
        'a way the plan depends on: the team has to prepare it and send it again.',
    tags,
    requestParams: { id: AccommodationIdSchema },
    responseSchema: OwnerConversionDetailSchema.nullable(),
    handler: async (ctx, params) => {
        const actor = getActorFromContext(ctx);
        const conversion = await findOwnOpenConversion({
            actor,
            accommodationId: params.id as string
        });
        if (!conversion) return null;
        const { preview, planHash } = await readOwnerPreview(actor, conversion);
        return { ...toOwnerConversion(conversion), preview, planHash };
    }
});

/** Accepts the plan the owner saw. A support session cannot do it for them. */
export const protectedAcceptConversionRoute = createProtectedRoute({
    method: 'post',
    actAs: 'DENY',
    path: '/{id}/conversion/{conversionId}/accept',
    listingAccess,
    summary: 'Accept the conversion of an own listing',
    description:
        '`planHash` is the one of the preview the owner saw: with another one it answers 409 ' +
        'CONVERSION_STALE. The listings change when the team applies it.',
    tags,
    requestParams: conversionParams,
    requestBody: AcceptConversionBodySchema,
    responseSchema: OwnerConversionSchema,
    successStatusCode: 200,
    handler: async (ctx, params, body) => {
        const actor = getActorFromContext(ctx);
        const conversionId = params.conversionId as string;
        await assertOwnConversion({ actor, accommodationId: params.id as string, conversionId });
        const { planHash } = body as AcceptConversionBody;
        return toOwnerConversion(await conversionService.accept({ actor, conversionId, planHash }));
    }
});

/** Declines a conversion that was sent, which closes it. */
export const protectedDeclineConversionRoute = createProtectedRoute({
    method: 'post',
    actAs: 'DENY',
    path: '/{id}/conversion/{conversionId}/decline',
    listingAccess,
    summary: 'Decline the conversion of an own listing',
    description: 'Closes the conversion and frees its listings, which do not change.',
    tags,
    requestParams: conversionParams,
    responseSchema: OwnerConversionSchema,
    successStatusCode: 200,
    handler: async (ctx, params) => {
        const actor = getActorFromContext(ctx);
        const conversionId = params.conversionId as string;
        await assertOwnConversion({ actor, accommodationId: params.id as string, conversionId });
        return toOwnerConversion(await conversionService.decline({ actor, conversionId }));
    }
});

/** Every conversion route of the owner, in mount order. */
export const protectedConversionRoutes = [
    protectedRequestConversionRoute,
    protectedGetConversionRoute,
    protectedAcceptConversionRoute,
    protectedDeclineConversionRoute
] as const;
