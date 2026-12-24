/**
 * Preview link management of one listing (HOS-354 §6.8), one set per vertical:
 *
 * ```
 * GET    /api/v1/protected/{accommodations|venues|experiences}/{id}/preview-link   status only
 * POST   /api/v1/protected/{accommodations|venues|experiences}/{id}/preview-link   issue or replace
 * DELETE /api/v1/protected/{accommodations|venues|experiences}/{id}/preview-link   idempotent revoke
 * ```
 *
 * All three need the same access as editing the listing (a foreign listing
 * answers 404). Responses are `private, no-store`: the POST body carries the
 * secret token.
 *
 * @module routes/listing-preview/protected/preview-link
 */

import {
    ListingPreviewLinkIssueSchema,
    ListingPreviewLinkRevokeSchema,
    ListingPreviewLinkStatusSchema
} from '@repo/schemas';
import type { Context } from 'hono';
import { z } from 'zod';
import {
    getListingPreviewLink,
    issueListingPreviewLink,
    type ListingPreviewVertical,
    revokeListingPreviewLink
} from '../../../services/listing-preview/listing-preview.service';
import { getActorFromContext } from '../../../utils/actor';
import { createProtectedRoute } from '../../../utils/route-factory';

const NO_STORE = 'private, no-store';
const PATH = '/{id}/preview-link';

/** Builds the three preview-link routes of one vertical. */
export function createListingPreviewLinkRoutes({
    vertical,
    tag
}: {
    readonly vertical: ListingPreviewVertical;
    readonly tag: string;
}) {
    const shared = {
        path: PATH,
        tags: [tag],
        requestParams: { id: z.string().uuid() },
        listingAccess: { vertical, operation: 'EDIT', idParam: 'id' }
    } as const;
    return {
        status: createProtectedRoute({
            ...shared,
            tags: [tag],
            method: 'get',
            summary: 'Get the preview link status of a listing',
            description:
                'Tells whether a live preview link exists and when it expires. Never returns the link.',
            responseSchema: ListingPreviewLinkStatusSchema,
            handler: async (ctx: Context, params: Record<string, unknown>) => {
                ctx.header('Cache-Control', NO_STORE);
                return getListingPreviewLink({ vertical, listingId: params.id as string });
            }
        }),
        issue: createProtectedRoute({
            ...shared,
            tags: [tag],
            method: 'post',
            summary: 'Issue the preview link of an unpublished listing',
            description:
                'Creates the secret preview token, replacing any previous one. Returned once. A published, moderated or deleted listing answers 404.',
            responseSchema: ListingPreviewLinkIssueSchema,
            handler: async (ctx: Context, params: Record<string, unknown>) => {
                ctx.header('Cache-Control', NO_STORE);
                return issueListingPreviewLink({
                    vertical,
                    listingId: params.id as string,
                    actorId: getActorFromContext(ctx).id
                });
            }
        }),
        revoke: createProtectedRoute({
            ...shared,
            tags: [tag],
            method: 'delete',
            summary: 'Revoke the preview link of a listing',
            description: 'Revokes the live link. Idempotent.',
            responseSchema: ListingPreviewLinkRevokeSchema,
            handler: async (ctx: Context, params: Record<string, unknown>) => {
                ctx.header('Cache-Control', NO_STORE);
                return revokeListingPreviewLink({ vertical, listingId: params.id as string });
            }
        })
    } as const;
}
