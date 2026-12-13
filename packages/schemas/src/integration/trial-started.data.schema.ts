import { z } from 'zod';
import { IntegrationIdSchema, IntegrationInstantSchema } from './integration-common.schema.js';

/** `data` of `trial.started` (contract v1, event 3). */
export const TrialStartedDataSchema = z
    .object({
        trialId: IntegrationIdSchema,
        startedAt: IntegrationInstantSchema,
        endsAt: IntegrationInstantSchema
    })
    .strict();

/** `data` of `trial.started`. */
export type TrialStartedData = z.infer<typeof TrialStartedDataSchema>;
