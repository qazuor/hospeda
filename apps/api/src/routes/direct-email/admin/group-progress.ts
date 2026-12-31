/**
 * Admin routes to follow a direct email to a group (HOS-3835), mounted at
 * `/api/v1/admin/direct-emails`.
 *
 * Both are reads behind `DIRECT_EMAIL_VIEW`, answer 404 for a message sent to typed addresses,
 * and change while the send runs, so no cache stores them.
 *
 * @module routes/direct-email/admin/group-progress
 */

import {
    DirectEmailGroupProgressSchema,
    DirectEmailGroupRecipientSchema,
    DirectEmailGroupRecipientSearchSchema,
    PermissionEnum
} from '@repo/schemas';
import { getActorFromContext } from '../../../utils/actor';
import { getPaginationResponse } from '../../../utils/pagination';
import { createAdminListRoute, createAdminRoute } from '../../../utils/route-factory';
import { z } from '../../../utils/zod';
import { getDirectEmailGroupService, unwrapDirectEmailResult } from '../_singletons';

const requestParams = { id: z.string().uuid('Direct email ID must be a valid UUID') };

/** GET /{id}/progress: state of a group send and how many people have each result. */
export const adminGetDirectEmailGroupProgressRoute = createAdminRoute({
    method: 'get',
    path: '/{id}/progress',
    summary: 'Get direct email group progress (admin)',
    description:
        'Returns the state of a direct email to a group and how many people have each result. 404 for a message sent to typed addresses.',
    tags: ['Direct emails'],
    requiredPermissions: [PermissionEnum.DIRECT_EMAIL_VIEW],
    requestParams,
    responseSchema: DirectEmailGroupProgressSchema,
    handler: async (ctx, params) => {
        ctx.header('Cache-Control', 'no-store');
        return unwrapDirectEmailResult(
            await getDirectEmailGroupService().getProgress(getActorFromContext(ctx), {
                id: params.id as string
            })
        );
    }
});

/** GET /{id}/recipients: the people of a group send with their result, page by page. */
export const adminListDirectEmailGroupRecipientsRoute = createAdminListRoute({
    method: 'get',
    path: '/{id}/recipients',
    summary: 'List direct email group recipients (admin)',
    description:
        'Paginated people of a direct email to a group with their result, optionally only those with one result. 404 for a message sent to typed addresses.',
    tags: ['Direct emails'],
    requiredPermissions: [PermissionEnum.DIRECT_EMAIL_VIEW],
    requestParams,
    requestQuery: DirectEmailGroupRecipientSearchSchema.shape,
    responseSchema: DirectEmailGroupRecipientSchema,
    handler: async (ctx, params, _body, query) => {
        ctx.header('Cache-Control', 'no-store');
        const search = DirectEmailGroupRecipientSearchSchema.parse(query ?? {});
        const { items, total } = unwrapDirectEmailResult(
            await getDirectEmailGroupService().listRecipients(getActorFromContext(ctx), {
                id: params.id as string,
                ...search
            })
        );
        return { items: [...items], pagination: getPaginationResponse(total, search) };
    }
});
