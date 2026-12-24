/**
 * Protected patch amenity endpoint
 * Requires authentication and AMENITY_UPDATE permission
 */
import {
    AmenityIdSchema,
    AmenityProtectedSchema,
    type AmenityUpdateHttp,
    AmenityUpdateHttpSchema,
    type AmenityUpdateInput,
    httpToDomainAmenityUpdate,
    PermissionEnum
} from '@repo/schemas';
import { AmenityService, ServiceError } from '@repo/service-core';
import type { Context } from 'hono';
import { getActorFromContext } from '../../../utils/actor.js';
import { apiLogger } from '../../../utils/logger.js';
import { createProtectedRoute } from '../../../utils/route-factory.js';

const amenityService = new AmenityService({ logger: apiLogger });

/**
 * PATCH /api/v1/protected/amenities/:id
 * Patch amenity - Protected endpoint
 */
export const protectedPatchAmenityRoute = createProtectedRoute({
    method: 'patch',
    actAs: 'DENY',
    path: '/{id}',
    summary: 'Patch amenity',
    description: 'Partially updates an existing amenity. Requires AMENITY_UPDATE permission.',
    tags: ['Amenities'],
    requiredPermissions: [PermissionEnum.AMENITY_UPDATE],
    requestParams: {
        id: AmenityIdSchema
    },
    requestBody: AmenityUpdateHttpSchema.partial(),
    responseSchema: AmenityProtectedSchema,
    handler: async (
        ctx: Context,
        params: Record<string, unknown>,
        body: Record<string, unknown>
    ) => {
        const actor = getActorFromContext(ctx);
        // `httpToDomainAmenityUpdate` is identity except for one field, and that one
        // is INVERTED: `isActive` becomes `!isActive` under the name `isBuiltin`.
        // This route used to forward the raw body, and `AmenityUpdateInputSchema`
        // is NOT `.strict()`, so `isActive` was dropped in silence behind a 200 —
        // the toggle did nothing and said it worked (HOS-573).
        const domainInput: AmenityUpdateInput = httpToDomainAmenityUpdate(
            body as AmenityUpdateHttp
        );
        const result = await amenityService.update(actor, params.id as string, domainInput);

        if (result.error) {
            throw new ServiceError(result.error.code, result.error.message);
        }

        return result.data;
    }
});
