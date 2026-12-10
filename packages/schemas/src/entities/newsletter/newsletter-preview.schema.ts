import { z } from 'zod';
import { NewsletterScheduleBodyInputSchema } from './newsletter-schedule.schema';

/** Input boundary for a write-free preview using supplied campaign content. */
export const SendTestEmailFromContentSchema = z.object({
    campaign: z.object({
        id: z.string().uuid(),
        title: z.string(),
        subject: z.string(),
        bodyJson: z.unknown()
    }),
    toEmail: z.string().email(),
    schedule: NewsletterScheduleBodyInputSchema.pick({ publicName: true })
        .extend({ id: z.string().uuid() })
        .optional(),
    resolvedBodyJson: z.unknown().optional(),
    locale: z.enum(['es', 'en', 'pt']).default('es')
});

/** Content-based preview input before schema validation. */
export type SendTestEmailFromContentInput = z.input<typeof SendTestEmailFromContentSchema>;

/** Validated preview content, including the resolved locale. */
export type SendTestEmailFromContent = z.output<typeof SendTestEmailFromContentSchema>;
