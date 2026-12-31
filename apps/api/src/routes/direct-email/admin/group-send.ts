/**
 * Admin route that confirms a direct email to a group (HOS-3829), mounted at
 * `/api/v1/admin/direct-emails`. It freezes the list and leaves it in the queue: the request
 * itself sends nothing, the `direct-email-group-sender` cron does.
 *
 * @module routes/direct-email/admin/group-send
 */

import {
    DIRECT_EMAIL_AUDIENCE_CHANGED_REASON,
    DirectEmailAudienceChangedDetailsSchema,
    PermissionEnum,
    SendDirectEmailGroupRequestSchema,
    SendDirectEmailGroupResponseSchema
} from '@repo/schemas';
import type { EnqueuedDirectEmailGroup } from '@repo/service-core';
// `/types` is the ServiceError class `handleRouteError` checks with `instanceof`.
import { ServiceError } from '@repo/service-core/types';
import { getActorFromContext } from '../../../utils/actor';
import { createAdminRoute } from '../../../utils/route-factory';
import { getDirectEmailGroupService, unwrapDirectEmailResult } from '../_singletons';
import { SEND_RATE_LIMIT } from './messages';

/** POST /group: 201 for a new send, 200 when the key had already created it. */
export const adminSendDirectEmailGroupRoute = createAdminRoute({
    method: 'post',
    path: '/group',
    summary: 'Send direct email to a group (admin)',
    description:
        'Freezes who is in the group and leaves the email in the queue; at most 50 people per minute get it. Needs the count and the revision of the preview: 409 with the new numbers when the group changed. Repeating the idempotency key answers 200 with the send it created, and never a second one.',
    tags: ['Direct emails'],
    requiredPermissions: [PermissionEnum.DIRECT_EMAIL_SEND],
    requestBody: SendDirectEmailGroupRequestSchema,
    responseSchema: SendDirectEmailGroupResponseSchema,
    successStatusCode: (result) => ((result as EnqueuedDirectEmailGroup).isReplay ? 200 : 201),
    options: { customRateLimit: SEND_RATE_LIMIT },
    audit: { entity: 'direct-emails', action: 'send-group' },
    handler: async (ctx, _params, body) => {
        const result = await getDirectEmailGroupService().enqueue(
            getActorFromContext(ctx),
            SendDirectEmailGroupRequestSchema.parse(body)
        );
        if (result.error?.reason === DIRECT_EMAIL_AUDIENCE_CHANGED_REASON) {
            // These details reach the client: only the fields of the schema, whatever the
            // service sends.
            throw new ServiceError(
                result.error.code,
                result.error.message,
                DirectEmailAudienceChangedDetailsSchema.safeParse(result.error.details).data,
                result.error.reason
            );
        }
        return unwrapDirectEmailResult(result);
    }
});
