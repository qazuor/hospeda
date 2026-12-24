/**
 * PATCH /api/v1/protected/accommodations/:id/external-listings/:listingId
 *
 * Updates URL / toggle flags on an existing external listing config.
 *
 * SPEC-237 T-008 — protected owner route.
 * Permission: ACCOMMODATION_UPDATE_OWN (service enforces ownership).
 */
import { AccommodationExternalListingModel, AccommodationModel } from '@repo/db';
import {
    AccommodationExternalListingIdSchema,
    AccommodationExternalListingSchema,
    AccommodationIdSchema,
    type ServiceErrorCode,
    UpdateAccommodationExternalListingSchema
} from '@repo/schemas';
import { AccommodationExternalListingService, ServiceError } from '@repo/service-core';
import type { Context } from 'hono';
import { getActorFromContext } from '../../../utils/actor';
import { apiLogger } from '../../../utils/logger';
import { createProtectedRoute } from '../../../utils/route-factory';
import type { GoogleReputationRoute } from '../vertical';

const listingModel = new AccommodationExternalListingModel();
const accommodationModel = new AccommodationModel();
const listingService = new AccommodationExternalListingService(
    { logger: apiLogger },
    listingModel,
    accommodationModel
);

/**
 * PATCH /api/v1/protected/accommodations/:id/external-listings/:listingId
 *
 * Updates URL and/or toggle flags on an existing external listing config.
 * Platform is immutable — change it by deleting and re-creating the listing.
 */
/** Build the protected update-link route. */
export const createUpdateExternalListingRoute = (config?: GoogleReputationRoute) =>
    createProtectedRoute({
        method: 'patch',
        actAs: 'ALLOW',
        path: '/{id}/external-listings/{listingId}',
        anyOfPermissions: config ? [[config.own, config.editAll]] : undefined,
        summary: 'Update external listing config',
        description:
            'Updates URL and/or visibility toggle flags on an external listing config. Platform cannot be changed after creation.',
        tags: ['Accommodations', 'External Reputation'],
        requestParams: {
            id: AccommodationIdSchema,
            listingId: AccommodationExternalListingIdSchema
        },
        requestBody: UpdateAccommodationExternalListingSchema,
        responseSchema: AccommodationExternalListingSchema,
        handler: async (
            ctx: Context,
            params: Record<string, unknown>,
            body: Record<string, unknown>
        ) => {
            const actor = getActorFromContext(ctx);
            const listingId = params.listingId as string;

            const result = await listingService.update(
                actor,
                listingId,
                body as Parameters<typeof listingService.update>[2],
                undefined,
                config ? { vertical: config.vertical, listingId: params.id as string } : undefined
            );

            if (result.error) {
                throw new ServiceError(
                    result.error.code as ServiceErrorCode,
                    result.error.message,
                    result.error.details
                );
            }

            return result.data;
        }
    });

export const protectedUpdateExternalListingRoute = createUpdateExternalListingRoute();
