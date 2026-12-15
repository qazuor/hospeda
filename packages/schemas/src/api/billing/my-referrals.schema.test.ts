import { describe, expect, it } from 'vitest';
import { MyReferralsResponseSchema } from './my-referrals.schema.js';

/** HOS-3058: the response of `GET /api/v1/protected/referrals/me`. */
describe('MyReferralsResponseSchema', () => {
    const eligible = {
        eligible: true,
        code: 'AB3K9X2Q',
        link: 'https://hospeda.com.ar/r/AB3K9X2Q/',
        program: { rewardMonths: 1, annualCapMonths: 6 },
        referrals: [
            {
                id: '33333333-3333-4333-8333-333333333333',
                status: 'QUALIFYING',
                createdAt: '2026-12-01T10:00:00.000Z',
                qualifiedAt: null,
                rewardKind: null,
                rewardStatus: null,
                refereeDisplayName: 'Lucía'
            }
        ],
        summary: { monthsApplied: 0, monthsBanked: 0, capRemainingMonths: 6 }
    };

    it('accepts an eligible payload', () => {
        expect(MyReferralsResponseSchema.safeParse(eligible).success).toBe(true);
    });

    it('accepts eligible:false alone', () => {
        expect(MyReferralsResponseSchema.safeParse({ eligible: false }).success).toBe(true);
    });

    it('rejects a code on an ineligible answer', () => {
        expect(
            MyReferralsResponseSchema.safeParse({ eligible: false, code: 'AB3K9X2Q' }).success
        ).toBe(false);
    });

    it('rejects any extra referee field, such as an email', () => {
        const withEmail = {
            ...eligible,
            referrals: [{ ...eligible.referrals[0], refereeEmail: 'ana@example.com' }]
        };
        expect(MyReferralsResponseSchema.safeParse(withEmail).success).toBe(false);
    });
});
