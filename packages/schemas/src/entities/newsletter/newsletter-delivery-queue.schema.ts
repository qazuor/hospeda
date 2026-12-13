import { z } from 'zod';

/** Internal input for submitting already reserved deliveries to the queue. */
export const NewsletterEnqueueBatchesInputSchema = z.object({
    campaignId: z.string().uuid(),
    deliveryIds: z.array(z.string().uuid()).min(1),
    batchSize: z.number().int().min(1).max(1000).default(100),
    stableJobIds: z.boolean().optional()
});

/** Queue submission input before batch defaults are applied. */
export type NewsletterEnqueueBatchesInput = z.input<typeof NewsletterEnqueueBatchesInputSchema>;
