import {
    NewsletterScheduleOptOutListSchema,
    NewsletterScheduleOptOutParamsSchema,
    NewsletterScheduleOptOutRevertSchema
} from '@repo/schemas';
import { NewsletterScheduleOptOutService } from '@repo/service-core';
import type { ServiceOutput } from '@repo/service-core/types';
import { ServiceError } from '@repo/service-core/types';
import { getActorFromContext } from '../../../utils/actor';
import { createProtectedRoute } from '../../../utils/route-factory';

const service = new NewsletterScheduleOptOutService();
const path = '/newsletter/schedule-optouts';

function unwrap<T>({ result }: { readonly result: ServiceOutput<T> }): T {
    if (result.error) throw new ServiceError(result.error.code, result.error.message);
    return result.data;
}

/** List the newsletter preferences belonging to the session user. */
export const listScheduleOptOutsRoute = createProtectedRoute({
    method: 'get',
    path,
    summary: 'List own newsletter template opt-outs',
    tags: ['Newsletter'],
    description: 'Returns the email subscriber’s per-template preferences.',
    responseSchema: NewsletterScheduleOptOutListSchema,
    handler: async (ctx) =>
        unwrap({ result: await service.listOwn({ actor: getActorFromContext(ctx) }) })
});

/** Revert the session user's opt-out for a single template. */
export const revertScheduleOptOutRoute = createProtectedRoute({
    method: 'delete',
    actAs: 'DENY',
    path: `${path}/{scheduleId}`,
    summary: 'Revert own newsletter template opt-out',
    tags: ['Newsletter'],
    description: 'Removes an existing opt-out belonging to the authenticated subscriber.',
    requestParams: NewsletterScheduleOptOutParamsSchema.shape,
    responseSchema: NewsletterScheduleOptOutRevertSchema,
    handler: async (ctx, params) =>
        unwrap({
            result: await service.revertOwn({
                actor: getActorFromContext(ctx),
                scheduleId: params.scheduleId as string
            })
        })
});
