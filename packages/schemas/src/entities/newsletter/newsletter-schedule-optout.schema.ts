import { z } from 'zod';
import { NewsletterSubscriberStatusEnumSchema } from '../../enums/newsletter-subscriber-status.schema.js';

/** Input for explicit confirmation of a per-template opt-out. */
export const NewsletterScheduleOptOutBodySchema = z.object({
    token: z.string().trim().min(1).max(1024)
});

/** Public confirmation result. */
export const NewsletterScheduleOptOutResponseSchema = z.object({
    status: z.enum(['opted_out', 'already_opted_out']),
    publicName: z.string()
});

/** User-visible preference for a recurring newsletter. */
export const NewsletterScheduleOptOutListSchema = z.array(
    z.object({
        scheduleId: z.string().uuid(),
        publicName: z.string(),
        subscriberStatus: NewsletterSubscriberStatusEnumSchema,
        optedOutAt: z.string().datetime()
    })
);

/** Template identifier for a protected preference mutation. */
export const NewsletterScheduleOptOutParamsSchema = z.object({ scheduleId: z.string().uuid() });

/** Result of removing a preference. */
export const NewsletterScheduleOptOutRevertSchema = z.object({ status: z.literal('reverted') });
