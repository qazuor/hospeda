import { describe, expect, it } from 'vitest';
import {
    MyReferralsResponseSchema,
    MyReferralsSeenBodySchema,
    MyReferralsSeenResponseSchema
} from './my-referrals.schema.js';

/** HOS-3058: the response of `GET /api/v1/protected/referrals/me`. */
describe('MyReferralsResponseSchema', () => {
    const eligible = {
        eligible: true,
        enabled: true,
        code: 'AB3K9X2Q',
        link: 'https://hospeda.com.ar/r/AB3K9X2Q/',
        program: { rewardMonths: 1, annualCapMonths: 6 },
        readAt: '2026-12-15T12:00:00.000Z',
        referrals: [
            {
                id: '33333333-3333-4333-8333-333333333333',
                status: 'QUALIFYING',
                createdAt: '2026-12-01T10:00:00.000Z',
                qualifiedAt: null,
                rewardKind: null,
                rewardStatus: null,
                refereeDisplayName: 'Lucía',
                isNew: true
            }
        ],
        summary: { monthsApplied: 0, monthsBanked: 0, capRemainingMonths: 6 }
    };

    it('accepts an eligible payload', () => {
        expect(MyReferralsResponseSchema.safeParse(eligible).success).toBe(true);
    });

    it.each([true, false])('accepts eligible:false with enabled:%s', (enabled) => {
        expect(MyReferralsResponseSchema.safeParse({ eligible: false, enabled }).success).toBe(
            true
        );
    });

    it('requires enabled on an ineligible answer', () => {
        expect(MyReferralsResponseSchema.safeParse({ eligible: false }).success).toBe(false);
    });

    it('never calls a disabled program eligible', () => {
        expect(MyReferralsResponseSchema.safeParse({ ...eligible, enabled: false }).success).toBe(
            false
        );
    });

    it('rejects a code on an ineligible answer', () => {
        expect(
            MyReferralsResponseSchema.safeParse({
                eligible: false,
                enabled: true,
                code: 'AB3K9X2Q'
            }).success
        ).toBe(false);
    });

    it('rejects any extra referee field, such as an email', () => {
        const withEmail = {
            ...eligible,
            referrals: [{ ...eligible.referrals[0], refereeEmail: 'ana@example.com' }]
        };
        expect(MyReferralsResponseSchema.safeParse(withEmail).success).toBe(false);
    });

    it.each([
        ['the agreement reason', { reason: 'AGREEMENT_ONLY' }],
        ['an unknown field', { refereeEmail: 'ana@example.com' }]
    ])('rejects an eligible answer with %s', (_label, extra) => {
        expect(MyReferralsResponseSchema.safeParse({ ...eligible, ...extra }).success).toBe(false);
    });

    it('requires readAt on an eligible answer (HOS-3144)', () => {
        const { readAt: _readAt, ...withoutReadAt } = eligible;
        expect(MyReferralsResponseSchema.safeParse(withoutReadAt).success).toBe(false);
    });

    it('requires isNew on every referral (HOS-3144)', () => {
        const { isNew: _isNew, ...withoutIsNew } = eligible.referrals[0] ?? {};
        expect(
            MyReferralsResponseSchema.safeParse({ ...eligible, referrals: [withoutIsNew] }).success
        ).toBe(false);
    });
});

/** HOS-3437: the answer for a customer whose only title is an agreement. */
describe('MyReferralsResponseSchema — agreement only', () => {
    const agreementOnly = {
        eligible: false,
        enabled: true,
        reason: 'AGREEMENT_ONLY',
        program: { rewardMonths: 1, annualCapMonths: 6 },
        readAt: '2026-12-15T12:00:00.000Z',
        referrals: [],
        summary: { monthsApplied: 0, monthsBanked: 2, capRemainingMonths: 6 }
    };

    it('accepts the history and keeps every field', () => {
        expect(MyReferralsResponseSchema.parse(agreementOnly)).toEqual(agreementOnly);
    });

    it.each([
        ['a code', { code: 'AB3K9X2Q' }],
        ['a link', { link: 'https://hospeda.com.ar/r/AB3K9X2Q/' }],
        ['a disabled program', { enabled: false }],
        ['an unknown reason', { reason: 'OTHER' }],
        ['eligible: true', { eligible: true }]
    ])('rejects %s', (_label, change) => {
        expect(MyReferralsResponseSchema.safeParse({ ...agreementOnly, ...change }).success).toBe(
            false
        );
    });

    it.each([
        'reason',
        'program',
        'readAt',
        'referrals',
        'summary'
    ] as const)('requires %s', (field) => {
        const { [field]: _dropped, ...rest } = agreementOnly;
        expect(MyReferralsResponseSchema.safeParse(rest).success).toBe(false);
    });
});

/** HOS-3144: the response of `POST /api/v1/protected/referrals/me/seen`. */
describe('MyReferralsSeenResponseSchema', () => {
    it('accepts an ISO instant', () => {
        expect(
            MyReferralsSeenResponseSchema.safeParse({ seenAt: '2026-12-18T10:00:00.000Z' }).success
        ).toBe(true);
    });

    it('rejects a missing or non-ISO seenAt', () => {
        expect(MyReferralsSeenResponseSchema.safeParse({}).success).toBe(false);
        expect(MyReferralsSeenResponseSchema.safeParse({ seenAt: 'yesterday' }).success).toBe(
            false
        );
    });
});

/** HOS-3144: the body of `POST /api/v1/protected/referrals/me/seen`. */
describe('MyReferralsSeenBodySchema', () => {
    it('accepts the readAt of a GET answer', () => {
        expect(
            MyReferralsSeenBodySchema.safeParse({ readAt: '2026-12-18T10:00:00.000Z' }).success
        ).toBe(true);
    });

    it.each([
        {},
        { readAt: 'now' },
        { readAt: '2026-12-18T10:00:00.000Z', extra: 1 }
    ])('rejects %j', (body) => {
        expect(MyReferralsSeenBodySchema.safeParse(body).success).toBe(false);
    });
});
