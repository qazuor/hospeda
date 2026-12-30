import { z } from 'zod';
import { VerticalEnumSchema } from '../../enums/vertical.schema.js';

/**
 * The payer declares the provider account email that will authorize this attempt.
 * It is not a confirmed email and is never stored as one.
 */
export const StartSubscriptionRequestSchema = z.strictObject({
    billingOptionId: z.uuid(),
    payerEmail: z.string().trim().email().max(255),
    /**
     * HOS-3104: a discount code typed at checkout. It is redeemed on the pending
     * subscription, so the first payment is already discounted.
     */
    promoCode: z.string().trim().min(1).max(64).optional()
});

export type StartSubscriptionRequest = z.infer<typeof StartSubscriptionRequestSchema>;

/** Stable, closed reasons for the S1 rejection contract. */
export const StartSubscriptionRejectionReasonSchema = z.enum([
    'PLAN_NOT_FOR_SALE',
    'PREVIOUS_ATTEMPT_CLOSING',
    'COMMITMENT_TAKEN',
    'TOURIST_VIP_INHERITED',
    'PLAN_ALREADY_GRANTED',
    'CREATION_NOT_APPLIED',
    'PREVIOUS_ATTEMPT_IN_PROGRESS',
    'PROVIDER_REJECTED',
    'PLAN_NOT_SELF_SERVICE',
    'PROVIDER_BUSY',
    'PROVIDER_UNAVAILABLE',
    'VERTICAL_IN_AGREEMENT',
    'AGREEMENT_TOURIST_VIP_REDUNDANT'
]);

/**
 * The rejection reasons answered with 503 when the payment provider is transiently
 * failing (HOS-1968): `PROVIDER_BUSY` after a throttle (429), `PROVIDER_UNAVAILABLE`
 * after a 5xx or transport failure. Single source for the API route and the web.
 */
export const PROVIDER_TRANSIENT_REJECTION_REASONS = [
    'PROVIDER_BUSY',
    'PROVIDER_UNAVAILABLE'
] as const;

export type StartSubscriptionRejectionReason = z.infer<
    typeof StartSubscriptionRejectionReasonSchema
>;

/**
 * Why the payment provider refused to create a signup's authorization (HOS-2728), as far as a
 * MEASURED answer says: `PAYER_EMAIL_NOT_ACCEPTED` when the provider did not accept the payer
 * email (RP21 with test credentials, RP22 with production ones: an email containing `+`),
 * `PAYER_SITE_MISMATCH` when the email belongs to an account of another country (RP23,
 * HOS-3021), `CREATION_FAILED` for any other refusal (or a throttle), so nothing claims a cause
 * the provider did not state. Carried as `error.details.cause` of a `PROVIDER_REJECTED` 422 and as
 * `pendingAuthorization.rejection.cause` on Mi suscripción.
 */
export const SignupRejectionCauseSchema = z.enum([
    'PAYER_EMAIL_NOT_ACCEPTED',
    'PAYER_SITE_MISMATCH',
    'CREATION_FAILED'
]);
/**
 * Why the provider refused a signup's authorization, as the person is told (HOS-2728):
 * `PAYER_EMAIL_NOT_ACCEPTED` or `PAYER_SITE_MISMATCH` only from a measured answer, else
 * `CREATION_FAILED`. See {@link SignupRejectionCauseSchema}.
 */
export type SignupRejectionCause = z.infer<typeof SignupRejectionCauseSchema>;

/** Describes the persisted live row occupying a commitment slot. */
export const CommitmentTakenBySchema = z.enum(['SUCCESSOR_PENDING', 'LIVE_PRINCIPAL']);
export type CommitmentTakenBy = z.infer<typeof CommitmentTakenBySchema>;

export const StartSubscriptionResponseSchema = z.strictObject({
    subscriptionId: z.uuid(),
    authorizationId: z.string().min(1),
    checkoutUrl: z.url(),
    /** Vertical read from subscription.vertical on the persisted row. */
    vertical: VerticalEnumSchema,
    /** Expiration from subscription.authorization_window_ends_at. */
    authorizationWindowEndsAt: z.iso.datetime()
});

/** Path parameters for cancelling the authenticated user's pending signup attempt. */
export const PendingAttemptCancellationParamsSchema = z.strictObject({
    subscriptionId: z.uuid()
});

/** Successful result of cancelling a pending signup attempt. */
export const PendingAttemptCancellationResponseSchema = z.strictObject({
    subscriptionId: z.uuid(),
    outcome: z.enum(['ABANDONED', 'ALREADY_ABANDONED'])
});

/** Path parameters for checking the authenticated user's pending attempt with the provider. */
export const PendingAttemptCheckParamsSchema = z.strictObject({
    subscriptionId: z.uuid()
});

/**
 * What the provider says about a pending attempt before the payer goes back to its checkout
 * (HOS-4525): `OPEN` the checkout still works; `CLOSED` the provider cancelled it and the
 * attempt is over; `PROCESSING` it is authorized or has a charge being settled; `CHANGED` it was
 * closed another way, so the page must be read again.
 */
export const PendingAttemptCheckResponseSchema = z.strictObject({
    subscriptionId: z.uuid(),
    outcome: z.enum(['OPEN', 'CLOSED', 'PROCESSING', 'CHANGED'])
});
