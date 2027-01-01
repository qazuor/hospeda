import type { ApiError } from '@/lib/api/types';
import { isPayerEmailCause, resolveSignupRejection } from './signup-checkout';

const BLOCK_REASONS = new Set([
    'AGREEMENT_PREVIOUS_NOT_ENDED',
    'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION',
    'AGREEMENT_VERTICAL_HAS_PERMANENT_GRANT',
    'AGREEMENT_AMOUNT_OUT_OF_RANGE',
    'AGREEMENT_TOURIST_VIP_REDUNDANT',
    'NEW_PAID_SIGNUPS_FROZEN',
    'AGREEMENT_NOT_AVAILABLE'
]);
const AGREEMENT_ERRORS = new Set([
    'AGREEMENT_VERSION_NOT_OFFERED',
    'AGREEMENT_NOT_LIVE',
    'AGREEMENT_NOT_CARD',
    'COMMITMENT_TAKEN'
]);

/** Public presentation data; never includes the request or provider prose. */
export interface AgreementAuthorizeError {
    readonly kind: 'processing' | 'email_required' | 'email_rejected' | 'blocked' | 'error';
    readonly messageKey: string;
    readonly retryable: boolean;
    readonly autoRetry: boolean;
    readonly retryAfterMs: number;
}

/** Interpret both Retry-After wire formats against an injectable clock. */
export function agreementRetryDelay({
    value,
    now
}: {
    readonly value?: string;
    readonly now: number;
}): number {
    if (!value) return 0;
    const seconds = Number(value);
    const delay = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(value) - now;
    return Number.isFinite(delay) ? Math.min(3_600_000, Math.max(0, delay)) : 0;
}

/** Shared protected/public authorization rejection policy (AC-3.3 and AC-3.19). */
export function resolveAgreementAuthorizeError({
    error,
    surface,
    now = Date.now()
}: {
    readonly error: ApiError;
    readonly surface: 'account' | 'link';
    readonly now?: number;
}): AgreementAuthorizeError {
    const retryAfterMs = agreementRetryDelay({ value: error.retryAfter, now });
    const base = { retryAfterMs, autoRetry: false, retryable: true };
    if (error.status === 429)
        return {
            ...base,
            retryAfterMs: retryAfterMs || (surface === 'link' ? 60_000 : 0),
            kind: 'processing',
            messageKey: 'billing.agreements.processing.title'
        };
    if (
        error.status === 409 &&
        (error.reason === 'PREVIOUS_ATTEMPT_IN_PROGRESS' ||
            error.reason === 'PREVIOUS_ATTEMPT_CLOSING')
    ) {
        return {
            ...base,
            kind: 'processing',
            autoRetry: true,
            messageKey: `billing.agreements.errors.${error.reason}`
        };
    }
    if (error.status === 422 && error.reason === 'PAYER_EMAIL_REQUIRED') {
        return {
            ...base,
            kind: 'email_required',
            messageKey: 'billing.agreements.errors.PAYER_EMAIL_REQUIRED'
        };
    }
    if (
        (error.status === 409 || error.status === 422) &&
        error.reason &&
        BLOCK_REASONS.has(error.reason)
    ) {
        return {
            ...base,
            kind: 'blocked',
            retryable: false,
            messageKey: `billing.agreements.blocked.${error.reason}`
        };
    }
    if (error.status === 409 && error.reason && AGREEMENT_ERRORS.has(error.reason)) {
        return {
            ...base,
            kind: 'error',
            retryable: false,
            messageKey: `billing.agreements.errors.${error.reason}`
        };
    }
    if (error.status === 404 || error.status === 410) {
        return {
            ...base,
            kind: 'error',
            retryable: false,
            messageKey:
                surface === 'account'
                    ? 'billing.agreements.errors.AGREEMENT_NOT_LIVE'
                    : 'billing.agreements.link.noLongerValid'
        };
    }
    const rejection = resolveSignupRejection({ error });
    return {
        ...base,
        kind:
            error.status === 422 && isPayerEmailCause(rejection.cause) ? 'email_rejected' : 'error',
        messageKey: rejection.messageKey,
        retryable: rejection.retryable
    };
}
