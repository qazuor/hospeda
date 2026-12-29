/**
 * The closed translation of an authorize refusal for the holder of a link (AC-4.12, D21):
 * only the reasons listed here keep their identity, every other refusal is one generic 409.
 * No answer carries details about the customer, an id or an email.
 *
 * @module routes/billing-agreement/public/authorize-answer
 */

import { createLogger } from '@repo/logger';
import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '@repo/service-core';

const logger = createLogger('agreement-link-authorize');

/** Reasons that say nothing about the customer's other billing. A new one is hidden by default. */
const PUBLIC_REASONS: ReadonlySet<string> = new Set([
    'AGREEMENT_NOT_CARD',
    'PREVIOUS_ATTEMPT_IN_PROGRESS',
    'COMMITMENT_TAKEN',
    'PREVIOUS_ATTEMPT_CLOSING',
    'NEW_PAID_SIGNUPS_FROZEN',
    'PAYER_EMAIL_REQUIRED',
    'CREATION_NOT_APPLIED'
]);

/** Codes a domain refusal travels with; anything else unlisted is a server fault. */
const REFUSAL_CODES: ReadonlySet<ServiceErrorCode> = new Set([
    ServiceErrorCode.ALREADY_EXISTS,
    ServiceErrorCode.VALIDATION_ERROR,
    ServiceErrorCode.FORBIDDEN
]);

/** Transient provider answers, safe to publish without their details. */
const TRANSIENT_CODES: ReadonlySet<ServiceErrorCode> = new Set([
    ServiceErrorCode.SERVICE_UNAVAILABLE,
    ServiceErrorCode.PROVIDER_RATE_LIMITED,
    ServiceErrorCode.PROVIDER_TIMEOUT
]);

/**
 * Rebuilds an error of the LINK authorize as the one the public tier may answer.
 *
 * @param error - Whatever the authorization threw.
 * @returns A new error with no detail beyond a dead link's `cause`.
 */
export function toPublicAuthorizeError(error: unknown): ServiceError {
    if (error instanceof ServiceError) {
        const { code, reason, message } = error;
        if (code === ServiceErrorCode.NOT_FOUND)
            return new ServiceError(code, 'Payment link not found');
        if (code === ServiceErrorCode.GONE) {
            const { cause } = (error.details ?? {}) as { readonly cause?: unknown };
            return new ServiceError(
                code,
                'This payment link is no longer valid',
                { cause },
                reason
            );
        }
        if (TRANSIENT_CODES.has(code))
            return new ServiceError(
                code,
                'The payment provider is busy; try again in a minute',
                undefined,
                reason
            );
        if (reason && PUBLIC_REASONS.has(reason))
            return new ServiceError(code, message, undefined, reason);
        if (REFUSAL_CODES.has(code)) {
            // The real reason stays in our logs; it names no customer.
            logger.info({ code, reason }, 'Agreement link authorization refused');
            return new ServiceError(
                ServiceErrorCode.ALREADY_EXISTS,
                'This agreement is not available',
                undefined,
                'AGREEMENT_NOT_AVAILABLE'
            );
        }
    }
    logger.error(
        {
            errorName: error instanceof Error ? error.name : typeof error,
            ...(error instanceof ServiceError ? { code: error.code, reason: error.reason } : {})
        },
        'Agreement link authorization failed'
    );
    return new ServiceError(ServiceErrorCode.INTERNAL_ERROR, 'Agreement link authorization failed');
}
