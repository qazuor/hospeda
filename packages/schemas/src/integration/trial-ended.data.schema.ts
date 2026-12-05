import { z } from 'zod';
import { IntegrationIdSchema, IntegrationInstantSchema } from './integration-common.schema.js';

/** `data` of `trial.ended` (contract v1, event 5). */
export const TrialEndedDataSchema = z
    .object({
        trialId: IntegrationIdSchema,
        outcome: z.enum(['expired', 'converted']),
        endedAt: IntegrationInstantSchema
    })
    .strict();

/** `data` of `trial.ended`. */
export type TrialEndedData = z.infer<typeof TrialEndedDataSchema>;
