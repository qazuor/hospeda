import { z } from 'zod';
import { IntegrationIdSchema, IntegrationInstantSchema } from './integration-common.schema.js';

/** Immutable price decrease of an existing agreement payer (HOS-3523, contract v1). */
export const AgreementVersionChangedDataSchema = z
    .object({
        agreementId: IntegrationIdSchema,
        subscriptionId: IntegrationIdSchema,
        fromVersionId: IntegrationIdSchema,
        toVersionId: IntegrationIdSchema,
        previousAmountMinor: z.number().int().positive(),
        amountMinor: z.number().int().positive(),
        currency: z.literal('ARS'),
        effectiveAt: IntegrationInstantSchema
    })
    .strict();

/** Payload for the agreement version change integration event. */
export type AgreementVersionChangedData = z.infer<typeof AgreementVersionChangedDataSchema>;
