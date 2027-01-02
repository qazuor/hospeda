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
    AccommodationVideoOwnerStatusSchema,
    VerticalEnum
} from '@repo/schemas';
import type { Context } from 'hono';
import { toOwnerView } from '../../../services/accommodation-video/accommodation-video.service';
import { isPublicVideoRow } from '../../../utils/accommodation-video/public-hosted-video';
import { resolveVideoProvider } from '../../../utils/accommodation-video/resolve-video-provider';
import { canUploadAccommodationVideo } from '../../../utils/listing-access/accommodation-video-eligibility';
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
    responseSchema: AccommodationVideoOwnerStatusSchema,
    handler: async (ctx: Context, params: Record<string, unknown>) => {
        ctx.header('Cache-Control', 'no-store');
        const row = await accommodationVideoAssetModel.findLiveByAccommodation({
            accommodationId: params.id as string
        });
        // Same row and key rules as the public read, so the editor never claims a video is
        // visible after a downgrade or an add-on expiry.
        const ownerId = ctx.get('listingAccess')?.subjectId;
        const publiclyVisible =
            row !== null && ownerId && isPublicVideoRow(row)
                ? (
                      await canUploadAccommodationVideo({
                          ownerId,
                          accommodationId: params.id as string
                      })
                  ).eligible
                : false;
        return {
            publiclyVisible,
            video: row ? toOwnerView({ row, provider: resolveVideoProvider() }) : null
        };
    }
});
