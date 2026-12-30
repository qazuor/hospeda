import { OutgoingMailSummarySchema, PermissionEnum } from '@repo/schemas';
import { summarizeOutgoingMail } from '@repo/service-core';
import { getActorFromContext } from '../../../utils/actor';
import { getClock } from '../../../utils/clock';
import { createAdminRoute } from '../../../utils/route-factory';

/** Returns outgoing mail health from locally recorded sends and notices. */
export const outgoingMailSummaryRoute = createAdminRoute({
    method: 'get',
    path: '/summary',
    summary: 'Summarize outgoing mail',
    description: 'Counts recent mail statuses and reports provider notice availability.',
    tags: ['Outgoing mail'],
    requiredPermissions: [PermissionEnum.DIRECT_EMAIL_VIEW],
    rejectUnknownQuery: true,
    responseSchema: OutgoingMailSummarySchema,
    handler: async (ctx) =>
        summarizeOutgoingMail({ actor: getActorFromContext(ctx), clock: getClock().clock })
});
