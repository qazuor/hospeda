import {
    CreateNewsletterScheduleRequestSchema,
    CreateNewsletterScheduleVersionRequestSchema,
    NewsletterScheduleAdminDetailSchema,
    NewsletterScheduleAdminSearchSchema,
    NewsletterScheduleConfigSchema,
    NewsletterScheduleDetailSchema,
    NewsletterScheduleHistoryQuerySchema,
    NewsletterScheduleParamsSchema,
    NewsletterScheduleSchema,
    NewsletterScheduleVersionDetailSchema,
    NewsletterScheduleVersionParamsSchema,
    NewsletterScheduleVersionSchema,
    PermissionEnum,
    RenameNewsletterScheduleRequestSchema,
    UpdateNewsletterScheduleRecurrenceRequestSchema
} from '@repo/schemas';
import { NewsletterScheduleOptOutService } from '@repo/service-core';
import { getActorFromContext } from '../../../utils/actor';
import { env } from '../../../utils/env';
import { getPaginationResponse } from '../../../utils/pagination';
import { createAdminListRoute, createAdminRoute } from '../../../utils/route-factory';
import type { z } from '../../../utils/zod';
import { getDefaultScheduleService } from './_singletons';
import { scheduleResponse, unwrapScheduleResult } from './schedule-errors';

const tags = ['Newsletter'];
const requestParams = { id: NewsletterScheduleParamsSchema.shape.scheduleId };

/** Read the seven-day delivery cap used by the admin form. */
export const adminScheduleConfigRoute = createAdminRoute({
    method: 'get',
    path: '/schedules/config',
    summary: 'Get newsletter schedule settings',
    description: 'Returns the maximum counted deliveries per subscriber in seven rolling days.',
    tags,
    requiredPermissions: [PermissionEnum.NEWSLETTER_SCHEDULE_VIEW],
    responseSchema: NewsletterScheduleConfigSchema,
    handler: async () => ({ weeklyCap: env.HOSPEDA_NEWSLETTER_WEEKLY_CAP, softCapDays: 7 })
});

/** List recurring newsletter schedules. */
export const adminListSchedulesRoute = createAdminListRoute({
    method: 'get',
    path: '/schedules',
    summary: 'List newsletter schedules',
    description: 'Pages live templates by state and name.',
    tags,
    requiredPermissions: [PermissionEnum.NEWSLETTER_SCHEDULE_VIEW],
    requestQuery: NewsletterScheduleAdminSearchSchema.shape,
    responseSchema: NewsletterScheduleSchema,
    handler: async (ctx, _params, _body, query) => {
        const result = await getDefaultScheduleService().list(
            getActorFromContext(ctx),
            NewsletterScheduleAdminSearchSchema.parse(query)
        );
        const { items, total, page, pageSize } = unwrapScheduleResult({ result });
        return { items, pagination: getPaginationResponse(total, { page, pageSize }) };
    }
});

/** Create a paused template and its first version. */
export const adminCreateScheduleRoute = createAdminRoute({
    method: 'post',
    path: '/schedules',
    summary: 'Create newsletter schedule',
    description: 'Creates a paused template with its first immutable version and localized bodies.',
    tags,
    requiredPermissions: [PermissionEnum.NEWSLETTER_SCHEDULE_WRITE],
    requestBody: CreateNewsletterScheduleRequestSchema,
    responseSchema: NewsletterScheduleDetailSchema,
    handler: async (ctx, _params, body) =>
        scheduleResponse({
            ctx,
            result: await getDefaultScheduleService().create(
                getActorFromContext(ctx),
                body as z.input<typeof CreateNewsletterScheduleRequestSchema>
            )
        })
});

/** Read one schedule and its current version. */
export const adminGetScheduleRoute = createAdminRoute({
    method: 'get',
    path: '/schedules/{id}',
    summary: 'Get newsletter schedule',
    description: 'Returns the template with its current version and bodies.',
    tags,
    requestParams,
    requiredPermissions: [PermissionEnum.NEWSLETTER_SCHEDULE_VIEW],
    responseSchema: NewsletterScheduleAdminDetailSchema,
    handler: async (ctx, { id }) => {
        const actor = getActorFromContext(ctx);
        const scheduleId = id as string;
        const detail = unwrapScheduleResult({
            result: await getDefaultScheduleService().get(actor, { scheduleId })
        });
        const optOutCount = unwrapScheduleResult({
            result: await new NewsletterScheduleOptOutService().countBySchedule({
                actor,
                scheduleId
            })
        });
        return { ...detail, optOutCount };
    }
});

/** Rename the template without editing content. */
export const adminRenameScheduleRoute = createAdminRoute({
    method: 'patch',
    path: '/schedules/{id}',
    summary: 'Rename newsletter schedule',
    description: 'Updates the template name independently of its content.',
    tags,
    requestParams,
    requiredPermissions: [PermissionEnum.NEWSLETTER_SCHEDULE_WRITE],
    requestBody: RenameNewsletterScheduleRequestSchema,
    responseSchema: NewsletterScheduleSchema,
    handler: async (ctx, { id }, body) =>
        scheduleResponse({
            ctx,
            result: await getDefaultScheduleService().rename(getActorFromContext(ctx), {
                ...RenameNewsletterScheduleRequestSchema.parse(body),
                scheduleId: id as string
            })
        })
});

/** Change the recurrence and optional lifecycle limits. */
export const adminScheduleRecurrenceRoute = createAdminRoute({
    method: 'patch',
    path: '/schedules/{id}/recurrence',
    summary: 'Change newsletter recurrence',
    description: 'Replaces recurrence and optionally changes end limits.',
    tags,
    requestParams,
    requiredPermissions: [PermissionEnum.NEWSLETTER_SCHEDULE_MANAGE],
    requestBody: UpdateNewsletterScheduleRecurrenceRequestSchema,
    responseSchema: NewsletterScheduleSchema,
    handler: async (ctx, { id }, body) =>
        scheduleResponse({
            ctx,
            result: await getDefaultScheduleService().changeRecurrence(getActorFromContext(ctx), {
                scheduleId: id as string,
                data: UpdateNewsletterScheduleRecurrenceRequestSchema.parse(body)
            })
        })
});

/** Append a full immutable version. The service checks send-mode changes. */
export const adminCreateScheduleVersionRoute = createAdminRoute({
    method: 'post',
    path: '/schedules/{id}/versions',
    summary: 'Create newsletter schedule version',
    description: 'Appends a complete version and makes it current.',
    tags,
    requestParams,
    requiredPermissions: [PermissionEnum.NEWSLETTER_SCHEDULE_WRITE],
    requestBody: CreateNewsletterScheduleVersionRequestSchema,
    responseSchema: NewsletterScheduleDetailSchema,
    handler: async (ctx, { id }, body) => {
        const { expectedVersionId, ...version } =
            CreateNewsletterScheduleVersionRequestSchema.parse(body);
        return scheduleResponse({
            ctx,
            result: await getDefaultScheduleService().createVersion(getActorFromContext(ctx), {
                scheduleId: id as string,
                expectedVersionId,
                version
            })
        });
    }
});

/** Browse version history without loading all of the bodies. */
export const adminListScheduleVersionsRoute = createAdminListRoute({
    method: 'get',
    path: '/schedules/{id}/versions',
    summary: 'List newsletter schedule versions',
    description: 'Pages immutable version metadata, newest first.',
    tags,
    requestParams,
    requiredPermissions: [PermissionEnum.NEWSLETTER_SCHEDULE_VIEW],
    requestQuery: NewsletterScheduleHistoryQuerySchema.shape,
    responseSchema: NewsletterScheduleVersionSchema,
    handler: async (ctx, { id }, _body, query) => {
        const result = await getDefaultScheduleService().listVersions(getActorFromContext(ctx), {
            ...NewsletterScheduleHistoryQuerySchema.parse(query),
            scheduleId: id as string
        });
        const { items, total, page, pageSize } = unwrapScheduleResult({ result });
        return { items, pagination: getPaginationResponse(total, { page, pageSize }) };
    }
});

/** Read one version of the specified template. */
export const adminGetScheduleVersionRoute = createAdminRoute({
    method: 'get',
    path: '/schedules/{id}/versions/{versionId}',
    summary: 'Get newsletter schedule version',
    description: 'Returns the specified version and its localized bodies.',
    tags,
    requestParams: {
        ...requestParams,
        versionId: NewsletterScheduleVersionParamsSchema.shape.versionId
    },
    requiredPermissions: [PermissionEnum.NEWSLETTER_SCHEDULE_VIEW],
    responseSchema: NewsletterScheduleVersionDetailSchema,
    handler: async (ctx, { id, versionId }) =>
        scheduleResponse({
            ctx,
            result: await getDefaultScheduleService().getVersion(getActorFromContext(ctx), {
                scheduleId: id as string,
                versionId: versionId as string
            })
        })
});

/** Copy the current content to a new paused template. */
export const adminDuplicateScheduleRoute = createAdminRoute({
    method: 'post',
    path: '/schedules/{id}/duplicate',
    summary: 'Duplicate newsletter schedule',
    description: 'Copies current content into a new paused template.',
    tags,
    requestParams,
    requiredPermissions: [PermissionEnum.NEWSLETTER_SCHEDULE_WRITE],
    responseSchema: NewsletterScheduleDetailSchema,
    handler: async (ctx, { id }) =>
        scheduleResponse({
            ctx,
            result: await getDefaultScheduleService().duplicate(getActorFromContext(ctx), {
                scheduleId: id as string
            })
        })
});
