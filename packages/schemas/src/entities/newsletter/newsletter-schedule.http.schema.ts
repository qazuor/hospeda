import { z } from 'zod';
import {
    CreateNewsletterScheduleSchema,
    CreateNewsletterScheduleVersionSchema
} from './newsletter-schedule.crud.schema.js';
import { NewsletterScheduleLimitsSchema, RecurrenceSchema } from './newsletter-schedule.schema.js';

/** Schedule path parameters. */
export const NewsletterScheduleParamsSchema = z.object({ scheduleId: z.uuid() });

/** Request body to create a template and its first version. */
export const CreateNewsletterScheduleRequestSchema = CreateNewsletterScheduleSchema;

/** Request body to replace the current immutable version. */
export const CreateNewsletterScheduleVersionRequestSchema = CreateNewsletterScheduleVersionSchema;

/** Request body to replace recurrence and optionally change lifecycle limits. */
export const UpdateNewsletterScheduleRecurrenceRequestSchema =
    NewsletterScheduleLimitsSchema.partial()
        .extend({
            recurrence: RecurrenceSchema
        })
        .strict();

/** Internal operation envelope for appending an immutable version. */
export const NewsletterScheduleVersionInputSchema = NewsletterScheduleParamsSchema.extend({
    version: CreateNewsletterScheduleVersionSchema
});

/** Internal operation envelope for replacing recurrence. */
export const NewsletterScheduleRecurrenceInputSchema = NewsletterScheduleParamsSchema.extend({
    data: UpdateNewsletterScheduleRecurrenceRequestSchema
});
