import {
    NewsletterScheduleParamsSchema,
    NewsletterScheduleRunDetailSchema,
    NewsletterScheduleRunHistorySchema,
    NewsletterScheduleRunParamsSchema,
    NewsletterScheduleRunsQuerySchema,
    PermissionEnum
} from '@repo/schemas';
import { getActorFromContext } from '../../../utils/actor';
import { getPaginationResponse } from '../../../utils/pagination';
import { createAdminListRoute, createAdminRoute } from '../../../utils/route-factory';
import { getDefaultScheduleService } from './_singletons';
import { scheduleResponse, unwrapScheduleResult } from './schedule-errors';

/** Browse recorded newsletter slots. */
export const adminListScheduleRunsRoute = createAdminListRoute({
    method: 'get',
    path: '/schedules/{id}/runs',
    summary: 'List newsletter schedule runs',
    description: 'Pages recorded slots, optionally filtered by status.',
    tags: ['Newsletter'],
    requestParams: { id: NewsletterScheduleParamsSchema.shape.scheduleId },
    requestQuery: NewsletterScheduleRunsQuerySchema.shape,
    requiredPermissions: [PermissionEnum.NEWSLETTER_SCHEDULE_VIEW],
    responseSchema: NewsletterScheduleRunHistorySchema,
    handler: async (ctx, { id }, _body, query) => {
        const result = await getDefaultScheduleService().listRuns(getActorFromContext(ctx), {
            ...NewsletterScheduleRunsQuerySchema.parse(query),
            scheduleId: id as string
        });
        const { items, total, page, pageSize } = unwrapScheduleResult({ result });
        return { items, pagination: getPaginationResponse(total, { page, pageSize }) };
    }
});

/** Inspect one recorded slot belonging to this schedule. */
export const adminGetScheduleRunRoute = createAdminRoute({
    method: 'get',
    path: '/schedules/{id}/runs/{runId}',
    summary: 'Get newsletter schedule run',
    description: 'Returns the run report, warnings, delivered item groups and campaign IDs.',
    tags: ['Newsletter'],
    requestParams: {
        id: NewsletterScheduleRunParamsSchema.shape.scheduleId,
        runId: NewsletterScheduleRunParamsSchema.shape.runId
    },
    requiredPermissions: [PermissionEnum.NEWSLETTER_SCHEDULE_VIEW],
    responseSchema: NewsletterScheduleRunDetailSchema,
    handler: async (ctx, { id, runId }) =>
        scheduleResponse({
            ctx,
            result: await getDefaultScheduleService().getRun(getActorFromContext(ctx), {
                scheduleId: id as string,
                runId: runId as string
            })
        })
});
