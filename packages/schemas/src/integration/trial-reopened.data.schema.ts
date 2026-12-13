import { z } from 'zod';
import { IntegrationIdSchema, IntegrationInstantSchema } from './integration-common.schema.js';

/**
 * `data` of `trial.reopened` (contract v1, event 5b; HOS-2983).
 *
 * Same shape as `trial.extended` on purpose: a consumer reads both the same way.
 * `previousEndsAt` is the end of the expired cycle the reopen brought back.
 */
export const TrialReopenedDataSchema = z
    .object({
        trialId: IntegrationIdSchema,
        endsAt: IntegrationInstantSchema,
        previousEndsAt: IntegrationInstantSchema
    })
    .strict();

/** `data` of `trial.reopened`. */
export type TrialReopenedData = z.infer<typeof TrialReopenedDataSchema>;
