import { describe, expect, it } from 'vitest';
import {
    agreementRetryDelay,
    resolveAgreementAuthorizeError
} from '../../../src/lib/billing/agreement-authorize-error';

describe('agreement authorization errors', () => {
    it.each([
        404, 410
    ])('maps an unavailable account agreement (%s) without mentioning a link', (status) => {
        expect(
            resolveAgreementAuthorizeError({
                surface: 'account',
                error: { status, message: '' }
            })
        ).toMatchObject({
            retryable: false,
            messageKey: 'billing.agreements.errors.AGREEMENT_NOT_LIVE'
        });
    });
    it.each([
        '2147484',
        '999999999999',
        'Fri, 01 Jan 2100 00:00:00 GMT'
    ])('caps excessive Retry-After %s at one hour', (value) => {
        expect(agreementRetryDelay({ value, now: 0 })).toBe(3_600_000);
    });
    it.each([
        'AGREEMENT_PREVIOUS_NOT_ENDED',
        'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION',
        'AGREEMENT_VERTICAL_HAS_PERMANENT_GRANT',
        'NEW_PAID_SIGNUPS_FROZEN'
    ])('maps protected blocking reason %s', (reason) => {
        expect(
            resolveAgreementAuthorizeError({
                surface: 'account',
                error: { status: 409, reason, message: '' }
            })
        ).toMatchObject({
            kind: 'blocked',
            retryable: false,
            messageKey: `billing.agreements.blocked.${reason}`
        });
    });
    it.each([
        'AGREEMENT_AMOUNT_OUT_OF_RANGE',
        'AGREEMENT_TOURIST_VIP_REDUNDANT'
    ])('maps 422 blocker %s', (reason) => {
        expect(
            resolveAgreementAuthorizeError({
                surface: 'account',
                error: { status: 422, reason, message: '' }
            })
        ).toMatchObject({
            kind: 'blocked',
            retryable: false,
            messageKey: `billing.agreements.blocked.${reason}`
        });
    });
    it.each([
        'AGREEMENT_VERSION_NOT_OFFERED',
        'AGREEMENT_NOT_LIVE',
        'AGREEMENT_NOT_CARD',
        'COMMITMENT_TAKEN'
    ])('maps agreement rejection %s', (reason) => {
        expect(
            resolveAgreementAuthorizeError({
                surface: 'account',
                error: { status: 409, reason, message: '' }
            })
        ).toMatchObject({
            kind: 'error',
            retryable: false,
            messageKey: `billing.agreements.errors.${reason}`
        });
    });
    it.each([
        404, 410
    ])('maps an unavailable link (%s) without exposing server details', (status) => {
        expect(
            resolveAgreementAuthorizeError({
                surface: 'link',
                error: { status, message: 'private', details: { cause: 'VERSION_CLOSED' } }
            })
        ).toMatchObject({
            kind: 'error',
            retryable: false,
            messageKey: 'billing.agreements.link.noLongerValid'
        });
    });
    it.each([
        'PREVIOUS_ATTEMPT_IN_PROGRESS',
        'PREVIOUS_ATTEMPT_CLOSING'
    ])('AC-3.3: %s is processing, never blocked', (reason) => {
        expect(
            resolveAgreementAuthorizeError({
                surface: 'link',
                error: { status: 409, message: '', reason }
            })
        ).toMatchObject({
            kind: 'processing',
            autoRetry: true,
            messageKey: `billing.agreements.errors.${reason}`
        });
    });
    it('AC-4.13: rate limiting honors seconds and HTTP-date Retry-After', () => {
        expect(
            resolveAgreementAuthorizeError({
                surface: 'link',
                error: { status: 429, message: '', retryAfter: '3' }
            })
        ).toMatchObject({ kind: 'processing', retryAfterMs: 3000, autoRetry: false });
        expect(
            agreementRetryDelay({
                value: 'Thu, 01 Jan 2026 00:00:05 GMT',
                now: Date.parse('2026-01-01T00:00:00Z')
            })
        ).toBe(5000);
        expect(agreementRetryDelay({ value: 'invalid', now: 0 })).toBe(0);
        expect(agreementRetryDelay({ value: '-2', now: 0 })).toBe(0);
    });
    it.each([
        [
            422,
            'PAYER_EMAIL_REQUIRED',
            undefined,
            'email_required',
            'billing.agreements.errors.PAYER_EMAIL_REQUIRED'
        ],
        [
            422,
            'PROVIDER_REJECTED',
            'PAYER_EMAIL_NOT_ACCEPTED',
            'email_rejected',
            'billing.checkout.signup.rejection.payerEmailNotAccepted'
        ],
        [
            422,
            'PROVIDER_REJECTED',
            'PAYER_SITE_MISMATCH',
            'email_rejected',
            'billing.checkout.signup.rejection.payerSiteMismatch'
        ],
        [
            422,
            'PROVIDER_REJECTED',
            'CREATION_FAILED',
            'error',
            'billing.checkout.signup.rejection.providerRejected'
        ],
        [
            503,
            'PROVIDER_BUSY',
            undefined,
            'error',
            'billing.checkout.signup.rejection.providerBusy'
        ],
        [
            503,
            'PROVIDER_UNAVAILABLE',
            undefined,
            'error',
            'billing.checkout.signup.rejection.providerUnavailable'
        ],
        [
            502,
            'CREATION_NOT_APPLIED',
            undefined,
            'error',
            'billing.checkout.signup.rejection.generic'
        ],
        [
            409,
            'AGREEMENT_NOT_AVAILABLE',
            undefined,
            'blocked',
            'billing.agreements.blocked.AGREEMENT_NOT_AVAILABLE'
        ]
    ] as const)('maps %s %s %s', (status, reason, cause, kind, messageKey) => {
        expect(
            resolveAgreementAuthorizeError({
                surface: 'account',
                error: { status, reason, message: 'private provider prose', details: { cause } }
            })
        ).toMatchObject({ kind, messageKey, autoRetry: false });
    });
});
