/**
 * Admin queue of WhatsApp link review requests (HOS-2939 §6.4).
 *
 * - `GET  /link-reviews`               paginated list, `PENDING` by default;
 * - `GET  /link-reviews/{id}`          detail with both accounts;
 * - `POST /link-reviews/{id}/revoke`   frees the number, reason required;
 * - `POST /link-reviews/{id}/reject`   keeps the link, reason required.
 *
 * Every route requires `WHATSAPP_LINK_REVIEW_MANAGE`, checked by the factory
 * BEFORE any lookup (401 → 403 → 400 → 404 → 409). The reason is internal: it
 * is never shown to the person who asked (AC-22).
 *
 * @route /api/v1/admin/whatsapp-assistant/link-reviews
 * @module routes/whatsapp-assistant/admin/link-reviews
 */
import { whatsappLinkReviewRequestModel } from '@repo/db';
import {
    PermissionEnum,
    ServiceErrorCode,
    WhatsAppLinkReviewDetailSchema,
    WhatsAppLinkReviewListQuerySchema,
    WhatsAppLinkReviewListResponseSchema,
    WhatsAppLinkReviewResolveInputSchema,
    WhatsAppLinkReviewResolveResultSchema
} from '@repo/schemas';
import { ServiceError } from '@repo/service-core/types';
import type { Context } from 'hono';
import { z } from 'zod';
import { getActorFromContext } from '../../../utils/actor';
import { apiLogger } from '../../../utils/logger';
import { createAdminRoute } from '../../../utils/route-factory';
import {
    type LinkReviewAction,
    resolveLinkReview
} from '../../../whatsapp/linking/link-review-resolve';
import {
    toLinkReviewDetail,
    toLinkReviewListItem
} from '../../../whatsapp/linking/link-review-view';

const TAG = 'WhatsApp Assistant';
const PERMISSION = PermissionEnum.WHATSAPP_LINK_REVIEW_MANAGE;
const idParam = { id: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }) };

const notFound = (): ServiceError =>
    new ServiceError(ServiceErrorCode.NOT_FOUND, 'Link review request not found');

/** GET /link-reviews — the queue. */
export const listLinkReviewsRoute = createAdminRoute({
    method: 'get',
    path: '/link-reviews',
    summary: 'List WhatsApp link review requests',
    description:
        'Requests sent from the bot button «Pedir revisión» when a WhatsApp number is linked to another account. Filtered by `status` (PENDING by default), newest first, paginated with `page` + `pageSize`. A PENDING request whose target link is no longer active is marked SUPERSEDED when read (spec 6.3), so the filter matches what is shown. Requires WHATSAPP_LINK_REVIEW_MANAGE.',
    tags: [TAG],
    requiredPermissions: [PERMISSION],
    requestQuery: WhatsAppLinkReviewListQuerySchema.shape,
    responseSchema: WhatsAppLinkReviewListResponseSchema,
    handler: async (_ctx, _params, _body, query) => {
        const { status, page, pageSize } = WhatsAppLinkReviewListQuerySchema.parse(query ?? {});
        // Spec 6.3: the listing persists SUPERSEDED when it reads it, so the
        // status filter, the stored row and the display always agree.
        await whatsappLinkReviewRequestModel.supersedeStale({ now: new Date() });
        const { items, total } = await whatsappLinkReviewRequestModel.list({
            status,
            page,
            pageSize
        });
        return { items: items.map(toLinkReviewListItem), total, page, pageSize };
    },
    options: { customRateLimit: { requests: 120, windowMs: 60_000 } }
});

/** GET /link-reviews/{id} — detail. */
export const getLinkReviewRoute = createAdminRoute({
    method: 'get',
    path: '/link-reviews/{id}',
    summary: 'Get a WhatsApp link review request',
    description:
        'The request, the account currently holding the number and, when the requester sent a valid code (D-6), the requesting account. `canResolve` is false unless the request is PENDING and the number still has an active link. Requires WHATSAPP_LINK_REVIEW_MANAGE.',
    tags: [TAG],
    requiredPermissions: [PERMISSION],
    requestParams: idParam,
    responseSchema: WhatsAppLinkReviewDetailSchema,
    handler: async (_ctx: Context, params: Record<string, unknown>) => {
        const id = params.id as string;
        await whatsappLinkReviewRequestModel.supersedeStale({ now: new Date(), id });
        const row = await whatsappLinkReviewRequestModel.findDetail({ id });
        if (!row) throw notFound();
        return toLinkReviewDetail(row);
    },
    options: { customRateLimit: { requests: 120, windowMs: 60_000 } }
});

const buildResolveRoute = (action: LinkReviewAction) =>
    createAdminRoute({
        method: 'post',
        path: `/link-reviews/{id}/${action}`,
        summary:
            action === 'revoke'
                ? 'Revoke the WhatsApp link of the reviewed number'
                : 'Reject a WhatsApp link review request',
        description:
            action === 'revoke'
                ? 'Revokes the number’s CURRENT active link (kind ADMIN, with the admin and the reason) and marks the request REVOKED, in one transaction under a row lock. The old account gets an informative email with no requester data; the requester is told on WhatsApp if the 24 h window is open (otherwise on their next message) and by email when known. Reason 10–500 chars (400). 404 NOT_FOUND; 409 LINK_REVIEW_NOT_PENDING when already resolved or superseded. Requires WHATSAPP_LINK_REVIEW_MANAGE.'
                : 'Marks the request REJECTED and keeps the link. The requester is told it did not prosper, never the reason. Reason 10–500 chars (400). 404 NOT_FOUND; 409 LINK_REVIEW_NOT_PENDING when already resolved or superseded. Requires WHATSAPP_LINK_REVIEW_MANAGE.',
        tags: [TAG],
        requiredPermissions: [PERMISSION],
        requestParams: idParam,
        requestBody: WhatsAppLinkReviewResolveInputSchema,
        responseSchema: WhatsAppLinkReviewResolveResultSchema,
        successStatusCode: 200,
        handler: async (ctx: Context, params: Record<string, unknown>, body: unknown) => {
            const actor = getActorFromContext(ctx);
            const id = params.id as string;
            const { reason } = WhatsAppLinkReviewResolveInputSchema.parse(body);
            const result = await resolveLinkReview({
                requestId: id,
                action,
                actorId: actor.id,
                reason,
                now: new Date()
            });
            if (result.status === 'not_found') throw notFound();
            if (result.status === 'not_pending') {
                throw new ServiceError(
                    ServiceErrorCode.LINK_REVIEW_NOT_PENDING,
                    'The link review request is no longer pending',
                    { status: result.current }
                );
            }
            apiLogger.info(
                { requestId: id, adminId: actor.id, outcome: result.outcome },
                'whatsapp link review resolved'
            );
            return { id: result.id, status: result.outcome };
        },
        options: { customRateLimit: { requests: 30, windowMs: 60_000 } }
    });

/** POST /link-reviews/{id}/revoke */
export const revokeLinkReviewRoute = buildResolveRoute('revoke');

/** POST /link-reviews/{id}/reject */
export const rejectLinkReviewRoute = buildResolveRoute('reject');
