/**
 * Public read of an unpublished listing with its preview token (HOS-354 §6.8).
 *
 * ```
 * POST /api/v1/public/listing-preview/view   { token }
 * ```
 *
 * A POST with the token in the body, so the credential reaches no URL log and no
 * shared cache. Every miss (malformed, unknown, expired, revoked, replaced,
 * listing deleted or moderated) answers the same 404.
 *
 * @module routes/listing-preview/public/view
 */

import {
    type ListingPreviewView,
    ListingPreviewViewInputSchema,
    ListingPreviewViewSchema
} from '@repo/schemas';
import { entityNotFoundError } from '@repo/service-core';
import { readListingPreview } from '../../../services/listing-preview/listing-preview.service';
import { createPublicRoute } from '../../../utils/route-factory';

/** Reads the listing behind a preview token. */
export const publicListingPreviewViewRoute = createPublicRoute({
    method: 'post',
    actAs: 'ALLOW',
    path: '/view',
    summary: 'Read an unpublished listing with its preview token',
    description:
        'Returns the public payload of the listing, or only its address when it was already published. Any invalid token answers 404.',
    tags: ['Listing preview'],
    requestBody: ListingPreviewViewInputSchema,
    responseSchema: ListingPreviewViewSchema,
    // A read: it is a POST only to keep the token out of the URL.
    successStatusCode: 200,
    handler: async (ctx, _params, body): Promise<ListingPreviewView> => {
        ctx.header('Cache-Control', 'private, no-store');
        const view = await readListingPreview({ token: String(body.token) });
        if (!view) throw entityNotFoundError({ entityName: 'Listing' });
        return view;
    },
    options: { customRateLimit: { requests: 60, windowMs: 60_000 } }
});
