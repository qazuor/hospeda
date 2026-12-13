/**
 * GET /api/v1/protected/accommodations/{id}/videos/uploads (HOS-2033)
 *
 * Status of the listing's own MP4. Kept apart from the POST and DELETE routes (which gate on
 * write permissions) because this is an email-unverified closed-list READ_OWN read: it reads no
 * PermissionEnum value, and the HOS-1692 and HOS-1693 guards inspect whole files.
 */
import { accommodationVideoAssetModel } from '@repo/db';
import {
    AccommodationIdSchema,
    AccommodationVideoUploadStatusSchema,
    VerticalEnum
} from '@repo/schemas';
import type { Context } from 'hono';
import { toOwnerView } from '../../../services/accommodation-video/accommodation-video.service';
import { resolveVideoProvider } from '../../../utils/accommodation-video/resolve-video-provider';
import { createProtectedRoute } from '../../../utils/route-factory';

/** GET /api/v1/protected/accommodations/{id}/videos/uploads */
export const protectedGetAccommodationVideoRoute = createProtectedRoute({
    method: 'get',
    path: '/{id}/videos/uploads',
    summary: 'Status of the accommodation video (owner)',
    description:
        'Returns the live hosted video of the listing with its processing and review state.',
    tags: ['Accommodations', 'Media'],
    protectedTag: false,
    emailUnverifiedOperation: 'READ_OWN',
    // Owner read: no write permission, plan key or coverage required.
    listingAccess: { vertical: VerticalEnum.ACCOMMODATION, operation: 'READ_OWN', idParam: 'id' },
    requestParams: { id: AccommodationIdSchema },
    responseSchema: AccommodationVideoUploadStatusSchema,
    handler: async (ctx: Context, params: Record<string, unknown>) => {
        ctx.header('Cache-Control', 'no-store');
        const row = await accommodationVideoAssetModel.findLiveByAccommodation({
            accommodationId: params.id as string
        });
        return { video: row ? toOwnerView({ row, provider: resolveVideoProvider() }) : null };
    }
});
