/**
 * Admin route to stop a direct email to a group (HOS-3831), mounted at
 * `/api/v1/admin/direct-emails`.
 *
 * @module routes/direct-email/admin/group-stop
 */

import { DirectEmailGroupProgressSchema, PermissionEnum } from '@repo/schemas';
import { getActorFromContext } from '../../../utils/actor';
import { createAdminRoute } from '../../../utils/route-factory';
import { z } from '../../../utils/zod';
import { getDirectEmailGroupService, unwrapDirectEmailResult } from '../_singletons';

/** POST /{id}/stop: nobody else gets the email, and it cannot be resumed. */
export const adminStopDirectEmailGroupRoute = createAdminRoute({
    method: 'post',
    path: '/{id}/stop',
    summary: 'Stop direct email group send (admin)',
    description:
        'Stops a direct email to a group for good: whoever was waiting gets nothing, and the email already on its way ends. 404 for a message sent to typed addresses, 409 when it already finished or was stopped.',
    tags: ['Direct emails'],
    requiredPermissions: [PermissionEnum.DIRECT_EMAIL_SEND],
    requestParams: { id: z.string().uuid('Direct email ID must be a valid UUID') },
    responseSchema: DirectEmailGroupProgressSchema.pick({ groupStatus: true }),
    successStatusCode: 200,
    audit: { entity: 'direct-emails', action: 'stop' },
    handler: async (ctx, params) =>
        unwrapDirectEmailResult(
            await getDirectEmailGroupService().stop(getActorFromContext(ctx), {
                id: params.id as string
            })
        )
});
