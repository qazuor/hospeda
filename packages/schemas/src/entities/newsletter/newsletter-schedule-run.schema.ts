import { z } from 'zod';
import { EntityTypeEnum } from '../../enums/entity-type.enum.js';
import { NewsletterScheduleRunStatusEnum } from '../../enums/newsletter-schedule-run-status.enum.js';
import { CampaignResolutionReportSchema } from './newsletter-resolved-content.schema.js';
import {
    NewsletterScheduleLocaleSchema,
    NewsletterScheduleTimestampSchema
} from './newsletter-schedule.schema.js';

/** Persisted report; the writer must sanitize error messages before saving them. */
export const NewsletterScheduleRunReportSchema = z.strictObject({
    ...CampaignResolutionReportSchema.shape,
    blocks: CampaignResolutionReportSchema.shape.blocks.optional(),
    localeReports: z
        .partialRecord(NewsletterScheduleLocaleSchema, CampaignResolutionReportSchema)
        .optional(),
    error: z.string().optional()
});

/** Persisted occurrence of a recurring template. */
export const NewsletterScheduleRunSchema = z.object({
    id: z.uuid(),
    scheduleId: z.uuid(),
    versionId: z.uuid(),
    slotAt: NewsletterScheduleTimestampSchema,
    status: z.enum(NewsletterScheduleRunStatusEnum),
    statusReason: z.string().max(40).nullable(),
    isLate: z.boolean(),
    claimToken: z.uuid(),
    claimedAt: NewsletterScheduleTimestampSchema,
    generatedAt: NewsletterScheduleTimestampSchema.nullable(),
    reviewDeadlineAt: NewsletterScheduleTimestampSchema.nullable(),
    reminderSentAt: NewsletterScheduleTimestampSchema.nullable(),
    approvedAt: NewsletterScheduleTimestampSchema.nullable(),
    approvedBy: z.uuid().nullable(),
    sentAt: NewsletterScheduleTimestampSchema.nullable(),
    finishedAt: NewsletterScheduleTimestampSchema.nullable(),
    report: NewsletterScheduleRunReportSchema,
    warnings: z.array(z.string()),
    createdAt: NewsletterScheduleTimestampSchema,
    updatedAt: NewsletterScheduleTimestampSchema
});

/** Validated run row. */
export type NewsletterScheduleRun = z.infer<typeof NewsletterScheduleRunSchema>;

/** Delivered entity recorded for subsequent editions' deduplication. */
export const NewsletterScheduleRunItemSchema = z.object({
    id: z.uuid(),
    runId: z.uuid(),
    blockKey: z.string().min(1).max(64),
    entityType: z.enum(EntityTypeEnum),
    entityId: z.uuid(),
    position: z.number().int().nonnegative().max(32767),
    isRepeat: z.boolean(),
    createdAt: NewsletterScheduleTimestampSchema
});

/** Validated dedup history row. */
export type NewsletterScheduleRunItem = z.infer<typeof NewsletterScheduleRunItemSchema>;
