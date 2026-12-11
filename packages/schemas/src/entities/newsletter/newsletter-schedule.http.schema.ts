import { z } from 'zod';
import { AdminSearchBaseSchema } from '../../common/admin-search.schema.js';
import { NewsletterScheduleRunStatusEnum } from '../../enums/newsletter-schedule-run-status.enum.js';
import { NewsletterCampaignSchema } from './newsletter-campaign.schema.js';
import {
    CreateNewsletterScheduleSchema,
    CreateNewsletterScheduleVersionSchema
} from './newsletter-schedule.crud.schema.js';
import {
    NewsletterScheduleBodySchema,
    NewsletterScheduleLimitsSchema,
    NewsletterScheduleLocaleSchema,
    NewsletterScheduleSchema,
    NewsletterScheduleSegmentKeySchema,
    NewsletterScheduleVersionSchema,
    RecurrenceSchema
} from './newsletter-schedule.schema.js';
import {
    NewsletterScheduleRunItemSchema,
    NewsletterScheduleRunSchema
} from './newsletter-schedule-run.schema.js';

/** Schedule path parameters. */
export const NewsletterScheduleParamsSchema = z.object({ scheduleId: z.uuid() });

/** Parent and immutable version identifiers for version detail. */
export const NewsletterScheduleVersionParamsSchema = NewsletterScheduleParamsSchema.extend({
    versionId: z.uuid()
});

/** Parent and run identifiers for run detail. */
export const NewsletterScheduleRunParamsSchema = NewsletterScheduleParamsSchema.extend({
    runId: z.uuid()
});

/** Request body to create a template and its first version. */
export const CreateNewsletterScheduleRequestSchema = CreateNewsletterScheduleSchema;

const expectedVersion = { expectedVersionId: z.uuid() };

/** Request body to replace the current immutable version from a known base. */
export const CreateNewsletterScheduleVersionRequestSchema =
    CreateNewsletterScheduleVersionSchema.safeExtend(expectedVersion);

/** A replacement version and the ID of the version from which it was edited. */
export type CreateNewsletterScheduleVersionRequest = z.infer<
    typeof CreateNewsletterScheduleVersionRequestSchema
>;

/** Request body to replace recurrence and optionally change lifecycle limits. */
export const UpdateNewsletterScheduleRecurrenceRequestSchema =
    NewsletterScheduleLimitsSchema.partial()
        .extend({
            recurrence: RecurrenceSchema
        })
        .strict();

/** Internal operation envelope for appending an immutable version. */
export const NewsletterScheduleVersionInputSchema = NewsletterScheduleParamsSchema.extend({
    ...expectedVersion,
    version: CreateNewsletterScheduleVersionSchema
});

/** Internal operation envelope for replacing recurrence. */
export const NewsletterScheduleRecurrenceInputSchema = NewsletterScheduleParamsSchema.extend({
    data: UpdateNewsletterScheduleRecurrenceRequestSchema
});

/** Update only the display name of a schedule. */
export const RenameNewsletterScheduleRequestSchema = NewsletterScheduleSchema.pick({
    name: true
}).strict();

/** Pause request, reserved for optional review controls in a later release. */
export const PauseNewsletterScheduleRequestSchema = z.object({}).strict();

/** Set or clear the exclusive skip boundary. */
export const SkipUntilNewsletterScheduleRequestSchema = z.strictObject({
    until: z.iso.datetime({ offset: true }).nullable()
});

/** Schedule pagination for immutable history. */
export const NewsletterScheduleHistoryQuerySchema = AdminSearchBaseSchema.pick({
    page: true,
    pageSize: true
});

/** Run history pagination and optional status filter. */
export const NewsletterScheduleRunsQuerySchema = NewsletterScheduleHistoryQuerySchema.extend({
    status: z.enum(NewsletterScheduleRunStatusEnum).optional()
});

/** A version and its localized content. */
export const NewsletterScheduleVersionDetailSchema = z.object({
    version: NewsletterScheduleVersionSchema,
    bodies: z.array(NewsletterScheduleBodySchema)
});

/** A template with its current content. */
export const NewsletterScheduleDetailSchema = NewsletterScheduleVersionDetailSchema.extend({
    schedule: NewsletterScheduleSchema
});

/** Detail read includes the per-template subscriber opt-out count. */
export const NewsletterScheduleAdminDetailSchema = NewsletterScheduleDetailSchema.extend({
    optOutCount: z.number().int().nonnegative()
});

/** A recorded occurrence with its immutable version number, without version bodies. */
export const NewsletterScheduleRunHistorySchema = NewsletterScheduleRunSchema.extend({
    versionNumber: NewsletterScheduleVersionSchema.shape.versionNumber
});

/** Lightweight run history entry. */
export type NewsletterScheduleRunHistory = z.infer<typeof NewsletterScheduleRunHistorySchema>;

/** A recorded occurrence and its delivered content references. */
export const NewsletterScheduleRunDetailSchema = z.object({
    run: NewsletterScheduleRunHistorySchema,
    itemsByBlock: z.record(z.string(), z.array(NewsletterScheduleRunItemSchema)),
    campaigns: z.array(
        z.object({
            locale: NewsletterScheduleLocaleSchema,
            segmentKey: NewsletterScheduleSegmentKeySchema,
            campaignId: z.uuid(),
            status: NewsletterCampaignSchema.shape.status
        })
    ),
    /** @deprecated Use campaigns to see every segment. */
    campaignIdsByLocale: z.partialRecord(NewsletterScheduleLocaleSchema, z.uuid())
});

/** Request a specific simulated campaign email without writing a campaign. */
export const NewsletterScheduleTestSendRequestSchema = z.strictObject({
    simulationId: z.uuid(),
    locale: NewsletterScheduleLocaleSchema,
    segmentKey: NewsletterScheduleSegmentKeySchema.optional(),
    toEmail: z.email().optional()
});

/** Test-send delivery acknowledgement. */
export const NewsletterScheduleTestSendResponseSchema = z.object({
    sent: z.literal(true),
    sentTo: z.email()
});

/** Settings needed by the schedule form. */
export const NewsletterScheduleConfigSchema = z.object({
    weeklyCap: z.number().int().positive().optional(),
    /** @deprecated Use weeklyCap, the delivery limit over a rolling seven-day window. */
    softCapDays: z.number().int().nonnegative()
});
