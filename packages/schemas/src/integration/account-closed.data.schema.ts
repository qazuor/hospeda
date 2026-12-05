import { z } from 'zod';
import { IntegrationIdSchema } from './integration-common.schema.js';

/**
 * `data` of `account.closed` (contract v1, event 12). From this event on, no event
 * of that user carries personal fields.
 */
export const AccountClosedDataSchema = z
    .object({
        userId: IntegrationIdSchema
    })
    .strict();

/** `data` of `account.closed`. */
export type AccountClosedData = z.infer<typeof AccountClosedDataSchema>;
