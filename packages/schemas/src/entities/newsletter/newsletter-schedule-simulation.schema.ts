import { z } from 'zod';
import { CampaignResolutionReportSchema } from './newsletter-resolved-content.schema.js';
import {
    NewsletterScheduleLocaleSchema,
    NewsletterScheduleSegmentKeySchema,
    NewsletterScheduleVersionSchema
} from './newsletter-schedule.schema.js';

const subscriberCount = z.number().int().nonnegative();

/** Dry-run content and audience impact for a single schedule slot. */
export const NewsletterScheduleSimulationResponseSchema = z.object({
    simulationId: z.uuid(),
    versionNumber: NewsletterScheduleVersionSchema.shape.versionNumber,
    perLocale: z.array(
        z.object({
            locale: NewsletterScheduleLocaleSchema,
            segmentKey: NewsletterScheduleSegmentKeySchema.optional(),
            subject: z.string(),
            html: z.string(),
            itemsByBlock: z.record(z.string(), z.array(z.string()))
        })
    ),
    report: CampaignResolutionReportSchema,
    warnings: z.array(z.string()),
    wouldSkip: z.object({ reason: z.string() }).nullable(),
    nextSlotHasSkipNextRun: z.boolean(),
    excludedByMissingLocale: z.object({
        total: subscriberCount,
        byLocale: z.partialRecord(NewsletterScheduleLocaleSchema, subscriberCount)
    })
});

/** Parsed schedule simulation response. */
export type NewsletterScheduleSimulationResponse = z.infer<
    typeof NewsletterScheduleSimulationResponseSchema
>;
