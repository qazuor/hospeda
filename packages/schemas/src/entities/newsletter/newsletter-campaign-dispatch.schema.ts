import { z } from 'zod';
import { NewsletterPreviewSelectionSchema } from './newsletter-campaign.http.schema.js';

/** Internal dispatch input; dedup history and locale parity are never supplied through HTTP. */
export const NewsletterCampaignDispatchInputSchema = z.object({
    id: z.string().uuid(),
    recipientIds: z.array(z.uuid()).optional(),
    ignoreSoftCap: z.boolean().optional(),
    previewSelection: NewsletterPreviewSelectionSchema.optional(),
    history: z
        .array(
            z.object({
                blockKey: z.string(),
                sentAt: z.date(),
                itemIds: z.array(z.string().uuid())
            })
        )
        .optional()
});
