import { z } from 'zod';
import { NewsletterContentTypeEnum } from '../../enums/newsletter-content-type.enum.js';

/** Internal audience estimate; an absent override inherits the campaign's schedule policy. */
export const NewsletterAudienceEstimateInputSchema = z.object({
    id: z.string().uuid(),
    ignoreSoftCap: z.boolean().optional()
});

/** Internal subscriber eligibility filters for campaign dispatch and estimation. */
export const NewsletterEligibleAudienceInputSchema = z.object({
    recipientIds: z.array(z.uuid()).optional(),
    localeFilter: z.enum(['all', 'es', 'en', 'pt']),
    // Omit the window to bypass the soft cap (HOS-2613).
    weeklyCap: z.number().int().min(1).optional(),
    excludeOptedOutOfScheduleId: z.string().uuid().optional(),
    excludeRunId: z.string().uuid().optional(),
    deliveredReferenceAt: z.date().optional(),
    contentType: z.nativeEnum(NewsletterContentTypeEnum).optional()
});
