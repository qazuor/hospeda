/** HOS-4138 (AC-F2-1.9): rejecting a review or a reply requires a reason. */
import { describe, expect, it } from 'vitest';
import { ReviewModerateInputSchema } from '../../src';

describe('ReviewModerateInputSchema', () => {
    it.each([
        ['no reason', {}],
        ['an empty reason', { reason: '' }],
        ['a blank reason', { reason: '  \n\t' }]
    ])('refuses a rejection with %s, on the reason field', (_label, extra) => {
        const parsed = ReviewModerateInputSchema.safeParse({ decision: 'REJECTED', ...extra });

        expect(parsed.error?.issues).toEqual([
            expect.objectContaining({
                path: ['reason'],
                message: 'zodError.review.moderate.reason.requiredOnReject'
            })
        ]);
    });

    it('accepts a rejection with a reason, trimmed', () => {
        expect(
            ReviewModerateInputSchema.parse({ decision: 'REJECTED', reason: '  Spam  ' })
        ).toEqual({ decision: 'REJECTED', reason: 'Spam' });
    });

    it('accepts an approval without a reason', () => {
        expect(ReviewModerateInputSchema.safeParse({ decision: 'APPROVED' }).success).toBe(true);
    });

    it('measures the 1000 characters after trimming', () => {
        const reason = 'a'.repeat(1000);

        expect(
            ReviewModerateInputSchema.safeParse({ decision: 'REJECTED', reason: ` ${reason} ` })
                .success
        ).toBe(true);
        expect(
            ReviewModerateInputSchema.safeParse({ decision: 'REJECTED', reason: `${reason}a` })
                .success
        ).toBe(false);
    });
});
