/**
 * @file endpoints-referee-discount.test.ts
 * @description HOS-3104: the start body carries `promoCode` only when one was typed, and the two
 * referee discount reads call their routes and fail closed on a malformed payload.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/env', async (importActual) => ({
    ...(await importActual<typeof import('@/lib/env')>()),
    getApiUrl: vi.fn(() => 'http://api.test'),
    getInternalApiUrl: vi.fn(() => undefined),
    getInternalRequestSecret: vi.fn(() => undefined)
}));

import { billingSubscriptionApi } from '../../../src/lib/api/endpoints-protected';
import { referralsApi } from '../../../src/lib/api/endpoints-protected-referrals';
import { publicReferralApi } from '../../../src/lib/api/endpoints-public-referral';

const OPTION = '123e4567-e89b-42d3-a456-426614174000';
const offer = {
    discountKind: 'PERCENTAGE',
    value: 20,
    durationKind: 'FIRST_CHARGE',
    durationCharges: null
};

describe('HOS-3104 web endpoints', () => {
    const fetchMock = vi.fn();
    const answer = (data: unknown) =>
        fetchMock.mockResolvedValue({
            ok: true,
            status: 200,
            headers: new Headers({ 'content-type': 'application/json' }),
            json: async () => ({ success: true, data })
        });
    const lastCall = () => fetchMock.mock.calls.at(-1) as [string, RequestInit];
    beforeEach(() => {
        fetchMock.mockReset();
        vi.stubGlobal('fetch', fetchMock);
    });
    afterEach(() => vi.unstubAllGlobals());

    it('sends promoCode in the start body when one was typed', async () => {
        answer({});
        await billingSubscriptionApi.start({
            billingOptionId: OPTION,
            payerEmail: 'a@b.test',
            promoCode: 'AMIGOS10'
        });
        expect(lastCall()[0]).toContain('/api/v1/protected/billing/subscriptions');
        expect(JSON.parse(String(lastCall()[1].body))).toEqual({
            billingOptionId: OPTION,
            payerEmail: 'a@b.test',
            promoCode: 'AMIGOS10'
        });
    });

    it.each([undefined, ''])('omits the promoCode key when it is %j', async (promoCode) => {
        answer({});
        await billingSubscriptionApi.start({
            billingOptionId: OPTION,
            payerEmail: 'a@b.test',
            promoCode
        });
        const body = JSON.parse(String(lastCall()[1].body));
        expect(body).toEqual({ billingOptionId: OPTION, payerEmail: 'a@b.test' });
        expect('promoCode' in body).toBe(false);
    });

    it('reads the protected referee discount and parses it', async () => {
        answer({ eligible: true, offer });
        const result = await referralsApi.getRefereeDiscount();
        expect(lastCall()[0]).toContain('/api/v1/protected/referrals/referee-discount');
        expect(result).toEqual({ ok: true, data: { eligible: true, offer } });
    });

    it('fails closed on a malformed protected referee discount', async () => {
        answer({ eligible: 'yes' });
        const result = await referralsApi.getRefereeDiscount();
        expect(result.ok).toBe(false);
    });

    it('reads the public referee offer and parses it', async () => {
        answer({ offer });
        const result = await publicReferralApi.getRefereeOffer();
        expect(lastCall()[0]).toContain('/api/v1/public/referrals/referee-offer');
        expect(result).toEqual({ ok: true, data: { offer } });
    });

    it('fails closed on a malformed public referee offer', async () => {
        answer({ offer: { value: 'x' } });
        const result = await publicReferralApi.getRefereeOffer();
        expect(result.ok).toBe(false);
    });
});
