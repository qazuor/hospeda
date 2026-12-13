import {
    NewsletterScheduleParamsSchema,
    NewsletterScheduleSchema,
    PauseNewsletterScheduleRequestSchema,
    PermissionEnum,
    SkipUntilNewsletterScheduleRequestSchema
} from '@repo/schemas';
import { getActorFromContext } from '../../../utils/actor';
import { createAdminRoute } from '../../../utils/route-factory';
import { getDefaultScheduleService } from './_singletons';
import { scheduleResponse } from './schedule-errors';

const common = {
    method: 'post',
    tags: ['Newsletter'],
    requestParams: { id: NewsletterScheduleParamsSchema.shape.scheduleId },
    responseSchema: NewsletterScheduleSchema,
    successStatusCode: 200
} as const;

/** Activate a template for the first time. */
export const adminActivateScheduleRoute = createAdminRoute({
    ...common,
    tags: [...common.tags],
    path: '/schedules/{id}/activate',
    summary: 'Activate newsletter schedule',
    description: 'Starts a new template at its first future slot.',
    requiredPermissions: [PermissionEnum.NEWSLETTER_SCHEDULE_MANAGE],
    handler: async (ctx, { id }) =>
        scheduleResponse({
            ctx,
            result: await getDefaultScheduleService().activate(getActorFromContext(ctx), {
                scheduleId: id as string
            })
        })
});

/** Resume a paused template at the next future slot. */
export const adminResumeScheduleRoute = createAdminRoute({
    ...common,
    tags: [...common.tags],
    path: '/schedules/{id}/resume',
    summary: 'Resume newsletter schedule',
    description: 'Records skipped slots from the pause and starts at the next future slot.',
    requiredPermissions: [PermissionEnum.NEWSLETTER_SCHEDULE_MANAGE],
    handler: async (ctx, { id }) =>
        scheduleResponse({
            ctx,
            result: await getDefaultScheduleService().resume(getActorFromContext(ctx), {
                scheduleId: id as string
            })
        })
});

/** Pause future editions. */
export const adminPauseScheduleRoute = createAdminRoute({
    ...common,
    tags: [...common.tags],
    path: '/schedules/{id}/pause',
    summary: 'Pause newsletter schedule',
    description: 'Stops future sends while continuing to record paused slots.',
    requiredPermissions: [PermissionEnum.NEWSLETTER_SCHEDULE_MANAGE],
    requestBody: PauseNewsletterScheduleRequestSchema,
    requestBodyRequired: false,
    handler: async (ctx, { id }) =>
        scheduleResponse({
            ctx,
            result: await getDefaultScheduleService().pause(getActorFromContext(ctx), {
                scheduleId: id as string
            })
        })
});

/** Skip the next unclaimed slot. */
export const adminSkipNextScheduleRoute = createAdminRoute({
    ...common,
    tags: [...common.tags],
    path: '/schedules/{id}/skip-next',
    summary: 'Skip next newsletter slot',
    description: 'Arms a one-shot skip for the next unclaimed slot.',
    requiredPermissions: [PermissionEnum.NEWSLETTER_SCHEDULE_MANAGE],
    handler: async (ctx, { id }) =>
        scheduleResponse({
            ctx,
            result: await getDefaultScheduleService().skipNext(getActorFromContext(ctx), {
                scheduleId: id as string
            })
        })
});

/** Skip slots strictly before a timestamp, or clear the skip boundary. */
export const adminSkipUntilScheduleRoute = createAdminRoute({
    ...common,
    tags: [...common.tags],
    path: '/schedules/{id}/skip-until',
    summary: 'Set newsletter skip boundary',
    description: 'Skips slots strictly before the timestamp; null clears the boundary.',
    requiredPermissions: [PermissionEnum.NEWSLETTER_SCHEDULE_MANAGE],
    requestBody: SkipUntilNewsletterScheduleRequestSchema,
    handler: async (ctx, { id }, body) =>
        scheduleResponse({
            ctx,
            result: await getDefaultScheduleService().skipUntil(getActorFromContext(ctx), {
                ...SkipUntilNewsletterScheduleRequestSchema.parse(body),
                scheduleId: id as string
            })
        })
});

/** End the template permanently. */
export const adminEndScheduleRoute = createAdminRoute({
    ...common,
    tags: [...common.tags],
    path: '/schedules/{id}/end',
    summary: 'End newsletter schedule',
    description: 'Permanently stops future editions of this template.',
    requiredPermissions: [PermissionEnum.NEWSLETTER_SCHEDULE_MANAGE],
    handler: async (ctx, { id }) =>
        scheduleResponse({
            ctx,
            result: await getDefaultScheduleService().end(getActorFromContext(ctx), {
                scheduleId: id as string
            })
        })
});
