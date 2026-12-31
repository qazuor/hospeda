import { describe, expect, it } from 'vitest';
import {
    AgreementAdjustmentRequestSchema,
    AgreementInterestRequestSchema,
    AgreementWelcomeSeenRequestSchema
} from '../../../src/api/billing/agreement-response.schema.js';

const identity = { versionId: crypto.randomUUID(), requestId: crypto.randomUUID() };
describe('agreement response contracts', () => {
    it('trims messages and accepts both inclusive limits', () => {
        expect(
            AgreementAdjustmentRequestSchema.parse({ ...identity, message: ' x ' }).message
        ).toBe('x');
        expect(
            AgreementAdjustmentRequestSchema.safeParse({ ...identity, message: 'x'.repeat(2000) })
                .success
        ).toBe(true);
    });
    it.each(['', '  \n ', 'x'.repeat(2001)])('rejects invalid message length', (message) => {
        expect(AgreementAdjustmentRequestSchema.safeParse({ ...identity, message }).success).toBe(
            false
        );
    });
    it.each([
        ['NUL', 'a\u0000b'],
        ['lone surrogate', 'a\ud800b']
    ])('rejects a message containing %s', (_name, message) => {
        const result = AgreementAdjustmentRequestSchema.safeParse({ ...identity, message });
        expect(result.success).toBe(false);
        expect(result.error?.issues).toEqual([
            expect.objectContaining({
                path: ['message'],
                message: 'zodError.common.text.unstorable'
            })
        ]);
    });
    it('closes bodies and validates request identity', () => {
        expect(
            AgreementAdjustmentRequestSchema.safeParse({
                ...identity,
                message: 'Hello',
                amountMinor: 1
            }).success
        ).toBe(false);
        expect(
            AgreementAdjustmentRequestSchema.safeParse({
                ...identity,
                requestId: 'invalid',
                message: 'Hello'
            }).success
        ).toBe(false);
        expect(AgreementInterestRequestSchema.safeParse(identity).success).toBe(true);
        expect(
            AgreementInterestRequestSchema.safeParse({ versionId: identity.versionId }).success
        ).toBe(false);
        expect(
            AgreementInterestRequestSchema.safeParse({
                versionId: identity.versionId,
                accepted: true
            }).success
        ).toBe(false);
        expect(AgreementWelcomeSeenRequestSchema.safeParse({}).success).toBe(true);
        expect(AgreementWelcomeSeenRequestSchema.safeParse({ seen: true }).success).toBe(false);
    });
});
