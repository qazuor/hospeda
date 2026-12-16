import { REFERRAL_ADMIN_REJECTIONS, ReferralAdminRejectionSchema } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { REFERRAL_ADMIN_REJECTION_ANSWERS } from '../../src/routes/billing-referral/admin/rejections';

describe('HOS-3059 referral admin rejection contract', () => {
    it('maps exactly the service rejection reasons and never labels a 4xx INTERNAL_ERROR', () => {
        expect(Object.keys(REFERRAL_ADMIN_REJECTION_ANSWERS).sort()).toEqual(
            [...REFERRAL_ADMIN_REJECTIONS].sort()
        );
        for (const answer of Object.values(REFERRAL_ADMIN_REJECTION_ANSWERS)) {
            expect(answer.status).toBeGreaterThanOrEqual(400);
            expect(answer.status).toBeLessThan(500);
            expect(answer.code).not.toBe('INTERNAL_ERROR');
        }
    });

    it('answers an in-flight reward with a 409 conflict', () => {
        expect(REFERRAL_ADMIN_REJECTION_ANSWERS.REFERRAL_REWARD_IN_FLIGHT).toEqual({
            status: 409,
            code: 'ALREADY_EXISTS'
        });
    });

    it('keeps the Zod mirror aligned with the tuple', () => {
        expect(ReferralAdminRejectionSchema.options).toEqual([...REFERRAL_ADMIN_REJECTIONS]);
    });
});
