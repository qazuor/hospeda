import { z } from 'zod';
import { storableText } from '../../common/storable-text.js';

/** Customer adjustment text is plain text, trimmed before enforcing the offer-response limit. */
export const AgreementAdjustmentRequestSchema = z.strictObject({
    versionId: z.string().uuid(),
    requestId: z.string().uuid(),
    message: storableText(z.string()).trim().min(1).max(2000)
});
/** Validated adjustment request. */
export type AgreementAdjustmentRequest = z.infer<typeof AgreementAdjustmentRequestSchema>;

/** Interest belongs to the exact offered version, never to replacement terms. */
export const AgreementInterestRequestSchema = z.strictObject({
    versionId: z.string().uuid(),
    requestId: z.string().uuid()
});
/** Validated interest request. */
export type AgreementInterestRequest = z.infer<typeof AgreementInterestRequestSchema>;

/** "Continue without an agreement" needs the explicit confirmation of the offered version. */
export const AgreementContinueWithoutRequestSchema = z.strictObject({
    versionId: z.string().uuid(),
    requestId: z.string().uuid(),
    confirmed: z.literal(true)
});
/** Validated confirmed continuation. */
export type AgreementContinueWithoutRequest = z.infer<typeof AgreementContinueWithoutRequestSchema>;

/** `WITHDRAWN` only after a safe close; `CLOSING` while a cancellation is still pending. */
export const AgreementContinueWithoutResponseSchema = z.strictObject({
    status: z.enum(['WITHDRAWN', 'CLOSING'])
});

/** Durable receipt returned by adjustment submission and replay. */
export const AgreementAdjustmentResponseSchema = z.strictObject({
    requestId: z.string().uuid(),
    createdAt: z.string().datetime()
});

/** Interest is informational and does not authorize a payment. */
export const AgreementInterestResponseSchema = z.strictObject({ recorded: z.literal(true) });

/** An explicit acknowledgement after rendering the welcome, not an implicit read side effect. */
export const AgreementWelcomeSeenRequestSchema = z.strictObject({});
/** Validated welcome acknowledgement. */
export type AgreementWelcomeSeenRequest = z.infer<typeof AgreementWelcomeSeenRequestSchema>;
