import { PaymentProviderError } from '@repo/payments';
import type { SignupRejectionCause } from '@repo/schemas';
import { ServiceErrorCode } from '@repo/schemas';
import type { Context } from 'hono';
import { createErrorResponse } from '../../utils/response-helpers';

/**
 * Translates a payment-provider refusal or transient failure of an authorization creation into
 * the same error S1 answers today (AC-3.19), shared by the agreement authorize paths.
 *
 * - A `REJECTED` creation refuses with 422 `VALIDATION_ERROR` / `PROVIDER_REJECTED`, carrying
 *   `details.cause` only from a measured refusal (`PAYER_EMAIL_NOT_ACCEPTED`,
 *   `PAYER_SITE_MISMATCH`), else `CREATION_FAILED`.
 * - A transient failure answers 503 `PROVIDER_RATE_LIMITED` / `PROVIDER_BUSY` or
 *   `SERVICE_UNAVAILABLE` / `PROVIDER_UNAVAILABLE`, with `Retry-After` when known.
 *
 * With `includeReads`, a transient failure reading a previous attempt answers that same 503.
 *
 * Any other error returns `null` so the caller keeps its own handling.
 *
 * @param input.error - The caught error.
 * @param input.ctx - The Hono context the response is built from.
 * @param input.includeReads - Whether transient read failures are answered too.
 * @returns The response to answer, or `null` when the error is not a provider authorize error.
 */
export function respondToAuthorizeProviderError(input: {
    readonly error: unknown;
    readonly ctx: Context;
    /** Also answer a transient READ failure with the retryable 503. S1 does not (HOS-3363). */
    readonly includeReads?: boolean;
}): Response | null {
    const { error, ctx } = input;

    if (
        error instanceof PaymentProviderError &&
        error.code === 'REJECTED' &&
        error.capability === 'authorize'
    ) {
        // HOS-2728: say why, but only from a measured refusal (RP21); else the generic cause.
        const cause: SignupRejectionCause =
            error.authorizationRefusal === 'PAYER_EMAIL_NOT_ACCEPTED' ||
            error.authorizationRefusal === 'PAYER_SITE_MISMATCH'
                ? error.authorizationRefusal
                : 'CREATION_FAILED';
        return createErrorResponse(
            {
                code: ServiceErrorCode.VALIDATION_ERROR,
                message: 'The payment provider rejected the payment details',
                reason: 'PROVIDER_REJECTED',
                details: { cause }
            },
            ctx,
            422
        );
    }

    if (
        error instanceof PaymentProviderError &&
        (error.capability === 'authorize' ||
            (input.includeReads === true && error.capability === 'read')) &&
        error.transient
    ) {
        // HOS-1968: a throttled or unavailable provider is a retryable 503, never a 500.
        const { kind, retryAfterSeconds } = error.transient;
        return createErrorResponse(
            {
                code:
                    kind === 'RATE_LIMITED'
                        ? ServiceErrorCode.PROVIDER_RATE_LIMITED
                        : ServiceErrorCode.SERVICE_UNAVAILABLE,
                message: 'The payment provider is busy; try again in a minute',
                reason: kind === 'RATE_LIMITED' ? 'PROVIDER_BUSY' : 'PROVIDER_UNAVAILABLE',
                ...(retryAfterSeconds === undefined
                    ? {}
                    : { details: { retryAfter: retryAfterSeconds } })
            },
            ctx,
            503,
            retryAfterSeconds === undefined
                ? undefined
                : { 'Retry-After': String(retryAfterSeconds) }
        );
    }

    return null;
}
