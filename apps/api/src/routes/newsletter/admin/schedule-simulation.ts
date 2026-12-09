import {
    NewsletterScheduleCalendarQuerySchema,
    NewsletterScheduleCalendarResponseSchema,
    NewsletterScheduleParamsSchema,
    NewsletterScheduleSimulationResponseSchema,
    NewsletterScheduleTestSendRequestSchema,
    NewsletterScheduleTestSendResponseSchema,
    PermissionEnum
} from '@repo/schemas';
import { getActorFromContext } from '../../../utils/actor';
import { createAdminRoute } from '../../../utils/route-factory';
import { getDefaultScheduleService } from './_singletons';
import { scheduleResponse } from './schedule-errors';

const requestParams = { id: NewsletterScheduleParamsSchema.shape.scheduleId };

/** Preview a resolved edition and its audience without claiming a slot. */
export const adminSimulateScheduleRoute = createAdminRoute({
    method: 'post',
    path: '/schedules/{id}/simulate',
    summary: 'Simulate newsletter schedule',
    description: 'Resolves and renders the edition and reports audience exclusions without writes.',
    tags: ['Newsletter'],
    requestParams,
    requiredPermissions: [PermissionEnum.NEWSLETTER_SCHEDULE_VIEW],
    responseSchema: NewsletterScheduleSimulationResponseSchema,
    successStatusCode: 200,
    handler: async (ctx, { id }) =>
        scheduleResponse({
            ctx,
            result: await getDefaultScheduleService().simulate(getActorFromContext(ctx), {
                scheduleId: id as string
            })
        })
});

/** Project upcoming newsletter slots. */
export const adminScheduleCalendarRoute = createAdminRoute({
    method: 'get',
    path: '/schedules/{id}/calendar',
    summary: 'Get newsletter schedule calendar',
    description: 'Projects upcoming slots with skip and end flags.',
    tags: ['Newsletter'],
    requestParams,
    requestQuery: NewsletterScheduleCalendarQuerySchema.shape,
    requiredPermissions: [PermissionEnum.NEWSLETTER_SCHEDULE_VIEW],
    responseSchema: NewsletterScheduleCalendarResponseSchema,
    handler: async (ctx, { id }, _body, query) =>
        scheduleResponse({
            ctx,
            result: await getDefaultScheduleService().calendar(getActorFromContext(ctx), {
                ...NewsletterScheduleCalendarQuerySchema.parse(query),
                scheduleId: id as string
            })
        })
});

/** Deliver one simulated locale to a test recipient. */
export const adminScheduleTestSendRoute = createAdminRoute({
    method: 'post',
    path: '/schedules/{id}/simulate/test-send',
    summary: 'Test-send simulated newsletter',
    description: 'Sends one simulated locale to the test recipient without storing a campaign.',
    tags: ['Newsletter'],
    requestParams,
    requestBody: NewsletterScheduleTestSendRequestSchema,
    requiredPermissions: [PermissionEnum.NEWSLETTER_CAMPAIGN_SEND],
    responseSchema: NewsletterScheduleTestSendResponseSchema,
    successStatusCode: 200,
    handler: async (ctx, { id }, body) =>
        scheduleResponse({
            ctx,
            result: await getDefaultScheduleService().testSendSimulation(getActorFromContext(ctx), {
                ...NewsletterScheduleTestSendRequestSchema.parse(body),
                scheduleId: id as string
            })
        })
});
