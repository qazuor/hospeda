/**
 * Preview link management of one listing (HOS-354 §6.8), one set per vertical:
 *
 * ```
 * GET    /api/v1/protected/{accommodations|venues|experiences}/{id}/preview-link   status only
 * POST   /api/v1/protected/{accommodations|venues|experiences}/{id}/preview-link   issue or replace
 * DELETE /api/v1/protected/{accommodations|venues|experiences}/{id}/preview-link   idempotent revoke
 * ```
 *
 * All three are for the listing's owner (a foreign listing answers 404). They use
 * `READ_OWN`, not `EDIT`: showing or revoking a preview writes nothing on the listing, and
 * `EDIT` refuses an ARCHIVED listing and one whose plan ended, both previewable. Responses are `private, no-store`: the POST body carries the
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

/**
 * Builds the three preview-link routes of one vertical. Each mount passes the literal
 * `listingAccess`, so the access guards read the vertical at the call site.
 */
export function createListingPreviewLinkRoutes({
    listingAccess,
    tag
}: {
    readonly listingAccess: {
        readonly vertical: ListingPreviewVertical;
        readonly operation: 'READ_OWN';
        readonly idParam: 'id';
    };
    readonly tag: string;
}) {
    const { vertical } = listingAccess;
    const shared = {
        path: PATH,
        tags: [tag],
        requestParams: { id: z.string().uuid() },
        listingAccess
    } as const;
    return {
        status: createProtectedRoute({
            ...shared,
            tags: [tag],
            method: 'get',
            summary: 'Get the preview link status of a listing',
            description:
                'Tells whether a live preview link exists and when it expires. Never returns the link.',
            // Only the read: issuing a public link still needs a verified email.
            emailUnverifiedOperation: 'READ_OWN',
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
            actAs: 'ALLOW',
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
            actAs: 'ALLOW',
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
