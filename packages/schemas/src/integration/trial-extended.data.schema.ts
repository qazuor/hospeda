import { z } from 'zod';
import { IntegrationIdSchema, IntegrationInstantSchema } from './integration-common.schema.js';

/** `data` of `trial.extended` (contract v1, event 4). */
export const TrialExtendedDataSchema = z
    .object({
        trialId: IntegrationIdSchema,
        endsAt: IntegrationInstantSchema,
        previousEndsAt: IntegrationInstantSchema
    })
    .strict();

/** `data` of `trial.extended`. */
export type TrialExtendedData = z.infer<typeof TrialExtendedDataSchema>;
