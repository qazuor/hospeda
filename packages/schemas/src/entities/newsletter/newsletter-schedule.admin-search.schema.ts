import { z } from 'zod';
import { AdminSearchBaseSchema } from '../../common/admin-search.schema.js';
import { NewsletterScheduleStateEnum } from '../../enums/newsletter-schedule-state.enum.js';

/** Admin schedule pagination, name search and lifecycle filter. */
export const NewsletterScheduleAdminSearchSchema = AdminSearchBaseSchema.pick({
    page: true,
    pageSize: true,
    search: true
}).extend({ state: z.enum(NewsletterScheduleStateEnum).optional() });

/** Parsed administrator schedule search. */
export type NewsletterScheduleAdminSearch = z.infer<typeof NewsletterScheduleAdminSearchSchema>;
