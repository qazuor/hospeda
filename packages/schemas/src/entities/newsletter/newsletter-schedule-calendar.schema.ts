import { z } from 'zod';
import { NewsletterScheduleTimestampSchema } from './newsletter-schedule.schema.js';

/** Number of upcoming slots to project. */
export const NewsletterScheduleCalendarQuerySchema = z.object({
    count: z.coerce.number().int().min(1).max(52).default(10)
});

/** Upcoming slot with local date and control flags. Auto mode generates no early draft. */
export const NewsletterScheduleCalendarItemSchema = z.object({
    slotAt: NewsletterScheduleTimestampSchema,
    localDate: z.iso.date(),
    skipped: z.boolean(),
    afterEnd: z.boolean(),
    draftAt: z.null()
});

/** Validated upcoming calendar slot. */
export type NewsletterScheduleCalendarItem = z.infer<typeof NewsletterScheduleCalendarItemSchema>;

/** Calendar projections returned in chronological order. */
export const NewsletterScheduleCalendarResponseSchema = z.array(
    NewsletterScheduleCalendarItemSchema
);
