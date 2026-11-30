import { describe, expect, it } from 'vitest';
import {
    appliedAuthorizationResult,
    isRecreatableCreationResult,
    isRejectedCreationResult,
    rejectedCreationResult,
    throttledCreationResult
} from '../../../../src/services/billing/subscription/resolve-live-commitment';

describe('HOS-2726 isRejectedCreationResult', () => {
    it('accepts only the stored provider rejection', () => {
        // Arrange
        const rejected = rejectedCreationResult();

        // Act
        const answer = isRejectedCreationResult(rejected);

        // Assert
        expect(answer).toBe(true);
    });

    it.each([
        ['throttled', throttledCreationResult()],
        [
            'applied',
            appliedAuthorizationResult({
                authorizationId: 'auth-1',
                checkoutUrl: 'https://example.test/checkout'
            })
        ],
        ['not applied', { authorizationId: 'auth-1', applied: false }],
        ['rejection with another code', { outcome: 'REJECTED_BY_PROVIDER', code: 'OTHER' }],
        ['unknown object', { outcome: 'SOMETHING_ELSE' }],
        ['null', null],
        ['string', 'REJECTED_BY_PROVIDER']
    ])('answers false for a %s result', (_label, result) => {
        expect(isRejectedCreationResult(result)).toBe(false);
    });

    it('leaves isRecreatableCreationResult grouping rejections with throttles', () => {
        expect(isRecreatableCreationResult(rejectedCreationResult())).toBe(true);
        expect(isRecreatableCreationResult(throttledCreationResult())).toBe(true);
    });
});
