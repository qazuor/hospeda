/**
 * GET /api/v1/protected/venues/{id}/videos/uploads (HOS-3066)
 *
 * Status of the listing's own MP4. Kept apart from the POST and DELETE routes (which gate on
 * write permissions) because this is an email-unverified closed-list READ_OWN read: it reads no
 * PermissionEnum value, and the HOS-1692 and HOS-1693 guards inspect whole files.
 */
import { ListingVideoUploadStatusSchema, VerticalEnum } from '@repo/schemas';
import type { Context } from 'hono';
import { z } from 'zod';
import { createProtectedRoute } from '../../../utils/route-factory';
import { handleListingVideoGet } from '../../listing-video/listing-video-handlers';

/** GET /api/v1/protected/venues/{id}/videos/uploads */
export const protectedGetVenueVideoRoute = createProtectedRoute({
    method: 'get',
    path: '/{id}/videos/uploads',
    summary: 'Status of the venue video (owner)',
    description:
        'Returns the live hosted video of the listing with its processing and review state.',
    tags: ['Venue', 'Media'],
    protectedTag: false,
    emailUnverifiedOperation: 'READ_OWN',
    // Owner read: no write permission, plan key or coverage required.
    listingAccess: { vertical: VerticalEnum.VENUE, operation: 'READ_OWN', idParam: 'id' },
    requestParams: { id: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }) },
    responseSchema: ListingVideoUploadStatusSchema,
    handler: async (ctx: Context, params: Record<string, unknown>) =>
        handleListingVideoGet({
            ctx,
            vertical: VerticalEnum.VENUE,
            listingId: params.id as string
        })
});
