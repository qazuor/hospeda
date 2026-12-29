/**
 * GET /api/v1/public/accommodations/:id/unit-availability
 *
 * How many units of each group are free for a whole stay (HOS-55 U6.5). The
 * listing page is cached, so this answer lives apart and is stored by nobody,
 * errors included. It carries group ids and counts only. A database failure
 * stays a 5xx: it is never rendered as zeros or as an empty list.
 */
import { AccommodationModel, countFreeUnitsByGroup } from '@repo/db';
import {
    type AccommodationFamily,
    AccommodationIdSchema,
    OccupancyDateSchema,
    PublicationStatusEnum,
    PublicUnitAvailabilitySchema,
    ServiceErrorCode,
    UnitAvailabilityQuerySchema
} from '@repo/schemas';
import { entityNotFoundError, ServiceError } from '@repo/service-core';
import type { MiddlewareHandler } from 'hono';
import { createPublicRoute } from '../../../utils/route-factory';
import { MISS_CACHE_CONTROL, setEdgeNoStore } from '../../calendar-export/public/feed';

/** Runs around validation and the handler, so 400, 404 and 5xx carry the headers too. */
const noStore: MiddlewareHandler = async (ctx, next) => {
    await next();
    ctx.header('Cache-Control', MISS_CACHE_CONTROL);
    setEdgeNoStore(ctx);
};

/** Free units per group of a published complex or hotel. */
export const publicGetUnitAvailabilityRoute = createPublicRoute({
    method: 'get',
    path: '/{id}/unit-availability',
    summary: 'Get free units per group for a stay (public)',
    description:
        'Returns, per unit group of a published complex or hotel, how many units are free every ' +
        'night of the half-open stay [checkIn, checkOut), of at most 366 nights. Never cached.',
    tags: ['Accommodations'],
    requestParams: { id: AccommodationIdSchema },
    requestQuery: { checkIn: OccupancyDateSchema, checkOut: OccupancyDateSchema },
    responseSchema: PublicUnitAvailabilitySchema,
    handler: async (_ctx, params, _body, query) => {
        const range = UnitAvailabilityQuerySchema.safeParse(query);
        if (!range.success) {
            throw new ServiceError(
                ServiceErrorCode.VALIDATION_ERROR,
                range.error.issues[0]?.message ?? 'Invalid stay'
            );
        }

        const accommodationId = params.id as string;
        const row = await new AccommodationModel().findById(accommodationId);
        // `family` is a NOT NULL column that the shared `Accommodation` type does not declare.
        const listing = row as (typeof row & { readonly family: AccommodationFamily }) | null;
        // One 404 for every miss, so the answer does not say which one it was.
        if (
            !listing ||
            listing.deletedAt ||
            listing.publicationStatus !== PublicationStatusEnum.PUBLISHED ||
            listing.family === 'SINGLE'
        ) {
            throw entityNotFoundError({ entityName: 'Accommodation' });
        }

        const groups = await countFreeUnitsByGroup({
            accommodationId,
            checkIn: new Date(range.data.checkIn),
            checkOut: new Date(range.data.checkOut)
        });
        return { groups };
    },
    options: { middlewares: [noStore] }
});
