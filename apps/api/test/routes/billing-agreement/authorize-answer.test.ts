/**
 * HOS-3367 (AC-4.12): the closed translation of a link refusal. A new block reason fails this
 * file until somebody decides whether the holder of a link may see it.
 */
import { AgreementAuthorizeBlockReasonSchema, ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '@repo/service-core';
import { describe, expect, it } from 'vitest';
import { toPublicAuthorizeError } from '../../../src/routes/billing-agreement/public/authorize-answer';

/** Every block reason, decided one by one. Do not add one without that decision. */
const DECIDED = {
    AGREEMENT_PREVIOUS_NOT_ENDED: 'AGREEMENT_NOT_AVAILABLE',
    AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION: 'AGREEMENT_NOT_AVAILABLE',
    AGREEMENT_VERTICAL_HAS_PERMANENT_GRANT: 'AGREEMENT_NOT_AVAILABLE',
    AGREEMENT_AMOUNT_OUT_OF_RANGE: 'AGREEMENT_NOT_AVAILABLE',
    AGREEMENT_TOURIST_VIP_REDUNDANT: 'AGREEMENT_NOT_AVAILABLE',
    NEW_PAID_SIGNUPS_FROZEN: 'NEW_PAID_SIGNUPS_FROZEN'
} as const;

const refusal = (reason: string, code = ServiceErrorCode.ALREADY_EXISTS) =>
    new ServiceError(code, `secret ${reason}`, { blocking: ['id'] }, reason);

describe('toPublicAuthorizeError', () => {
    it('has a decision for every block reason', () => {
        expect(Object.keys(DECIDED).sort()).toEqual(
            [...AgreementAuthorizeBlockReasonSchema.options].sort()
        );
    });

    it.each(Object.entries(DECIDED))('answers %s as %s without details', (reason, answered) => {
        const result = toPublicAuthorizeError(refusal(reason));
        expect(result.reason).toBe(answered);
        expect(result.details).toBeUndefined();
    });

    it.each([
        'AGREEMENT_NOT_CARD',
        'PREVIOUS_ATTEMPT_IN_PROGRESS',
        'COMMITMENT_TAKEN',
        'PREVIOUS_ATTEMPT_CLOSING',
        'PAYER_EMAIL_REQUIRED'
    ])('passes %s through without details', (reason) => {
        const result = toPublicAuthorizeError(refusal(reason));
        expect(result.reason).toBe(reason);
        expect(result.details).toBeUndefined();
    });

    it('hides a reason it has never heard of', () => {
        const result = toPublicAuthorizeError(refusal('SOMETHING_NEW'));
        expect(result).toMatchObject({
            code: 'ALREADY_EXISTS',
            reason: 'AGREEMENT_NOT_AVAILABLE',
            details: undefined
        });
        expect(result.message).not.toContain('secret');
    });

    it.each([
        ServiceErrorCode.INTERNAL_ERROR,
        ServiceErrorCode.CONFIGURATION_ERROR
    ])('keeps a %s as a server fault with a fixed message', (code) => {
        const result = toPublicAuthorizeError(refusal('AGREEMENT_CLAIM_WRITE_FAILED', code));
        expect(result).toMatchObject({ code: 'INTERNAL_ERROR', details: undefined });
        expect(result.message).not.toContain('secret');
    });

    it('keeps only the cause of a dead link', () => {
        const result = toPublicAuthorizeError(
            new ServiceError(
                ServiceErrorCode.GONE,
                'gone',
                { cause: 'USED', subscriptionId: 'x' },
                'AGREEMENT_LINK_NO_LONGER_VALID'
            )
        );
        expect(result.details).toEqual({ cause: 'USED' });
    });
});
