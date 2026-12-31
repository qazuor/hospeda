// @vitest-environment jsdom
/**
 * HOS-3460 (AC-3.20): the listing chat treats an agreed tourist plan as a VIP title, the account
 * line dates it, and the plan-change offer never finds it as a subscription.
 */
import { LimitKeyEnum } from '@repo/schemas';
import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useListingChatPlan } from '@/hooks/use-listing-chat-plan';
import { resolveHostPlanDateStep } from '@/lib/account/host-plan-step';
import { toAgreementTitles } from '@/lib/billing/agreement-titles';
import { findActiveSubscriptionId } from '@/lib/billing/plan-change-offer';

const { situation, listMine, effective, mine } = vi.hoisted(() => ({
    situation: vi.fn(),
    listMine: vi.fn(),
    effective: vi.fn(),
    mine: vi.fn()
}));
vi.mock('@/lib/billing/fetch-plans', () => ({
    fetchPublicPlans: async () => ({ ok: true, plans: [] })
}));
vi.mock('@/lib/api/endpoints-protected', () => ({
    billingSubscriptionApi: { pricingSituation: situation, listMine },
    effectiveSetApi: { get: effective }
}));
vi.mock('@/lib/api/endpoints-protected-agreements', () => ({ agreementsApi: { mine } }));

const response = (status: string, agreementStatus = 'ACTIVE', paymentMethod = 'CARD') => ({
    agreements: [
        {
            status: agreementStatus,
            payer: {
                status,
                nextChargeAt: '2026-12-11T12:00:00Z',
                graceEndsAt: null,
                serviceEndsAt: null
            },
            version: {
                paymentMethod,
                lines: [{ vertical: 'tourist', planName: 'Viajero acordado' }]
            }
        }
    ]
});

beforeEach(() => {
    vi.clearAllMocks();
    situation.mockResolvedValue({
        ok: true,
        data: { situation: 'AGREEMENT', agreementState: 'INCLUDED' }
    });
    effective.mockResolvedValue({
        ok: true,
        data: { limits: { [LimitKeyEnum.MAX_AI_CHAT_CONSUMER_PER_MONTH]: 30 } }
    });
    listMine.mockResolvedValue({ ok: true, data: { subscriptions: [] } });
});

describe('HOS-3460 agreed plan in the listing chat', () => {
    it.each([
        ['ACTIVE', true],
        ['GRACE_PERIOD', true],
        ['SUSPENDED', false]
    ])('answers a %s agreement with vip %s and the effective quota', async (status, vip) => {
        mine.mockResolvedValue({ ok: true, data: response(status) });

        const { result } = renderHook(() =>
            useListingChatPlan({ apiUrl: 'http://api', enabled: true, viewer: 'u1' })
        );

        await waitFor(() =>
            expect(result.current).toEqual({
                viewer: 'u1',
                name: 'Viajero acordado',
                vip,
                quota: 30
            })
        );
    });
});

describe('HOS-3460 agreed plan elsewhere', () => {
    it('is no plan while the offer is not activated', () => {
        const offered = response('PENDING_AUTHORIZATION', 'OFFERED');

        expect(toAgreementTitles({ response: offered as never })).toEqual([]);
    });

    it('dates the dashboard line with the next charge of the agreement', () => {
        const rows = toAgreementTitles({ response: response('ACTIVE') as never });

        expect(
            resolveHostPlanDateStep({
                rows,
                locale: 'es',
                now: Date.parse('2026-12-01T12:00:00Z')
            })
        ).toContain('10');
    });

    it.each([
        ['CARD', 'ACTIVE', { at: '2026-12-11T12:00:00Z' }],
        ['MANUAL', 'ACTIVE', null],
        ['CARD', 'GRACE_PERIOD', null]
    ])('maps the next charge of a %s payer in %s', (paymentMethod, status, nextCharge) => {
        const [title] = toAgreementTitles({
            response: response(status, 'ACTIVE', paymentMethod) as never
        });

        expect(title?.nextCharge).toEqual(nextCharge);
    });

    it('is never offered a plan change', async () => {
        mine.mockResolvedValue({ ok: true, data: response('ACTIVE') });
        // The own read excludes agreement children: only the other vertical is listed.
        listMine.mockResolvedValue({
            ok: true,
            data: { subscriptions: [{ id: 'venue-sub', vertical: 'venue', status: 'ACTIVE' }] }
        });

        expect(await findActiveSubscriptionId({ vertical: 'tourist' })).toBeNull();
        expect(await findActiveSubscriptionId({ vertical: 'venue' })).toBe('venue-sub');
    });
});
