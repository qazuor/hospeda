/**
 * GET /api/v1/admin/listing-photos/review
 *
 * The photos of accommodations, venues and experiences that wait for approval,
 * oldest first (HOS-4146).
 */
import { listPendingListingPhotos } from '@repo/db';
import {
    AdminPendingListingPhotoQuerySchema,
    AdminPendingListingPhotoSchema,
    ListingPhotoVerticalSchema,
    PermissionEnum
} from '@repo/schemas';
import { getPaginationResponse } from '../../../utils/pagination.js';
import { createAdminListRoute } from '../../../utils/route-factory.js';

/** Lists the listing photos that wait for approval. Never cached: it is a work queue. */
export const adminListPendingListingPhotosRoute = createAdminListRoute({
    method: 'get',
    path: '/review',
    summary: 'List listing photos waiting for approval',
    description:
        'Lists the PENDING photos of live listings, oldest first, with their listing, owner and uploader.',
    tags: ['Listing photos'],
    requiredPermissions: [PermissionEnum.LISTING_MODERATE],
    requestQuery: AdminPendingListingPhotoQuerySchema.shape,
    responseSchema: AdminPendingListingPhotoSchema,
    handler: async (ctx, _params, _body, query) => {
        ctx.header('Cache-Control', 'no-store');
        const { vertical, page, pageSize } = AdminPendingListingPhotoQuerySchema.parse(query);
        const { items, total } = await listPendingListingPhotos({
            verticals: vertical ? [vertical] : ListingPhotoVerticalSchema.options,
            page,
            pageSize
        });
        return {
            items: items.map((item) => ({ ...item, createdAt: item.createdAt.toISOString() })),
            pagination: getPaginationResponse(total, { page, pageSize })
        };
    }
});
