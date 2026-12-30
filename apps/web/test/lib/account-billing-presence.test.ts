import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { listMine, listRecurringAddons, mine } = vi.hoisted(() => ({
    mine: vi.fn(),
    listMine: vi.fn(),
    listRecurringAddons: vi.fn()
}));
vi.mock('@/lib/api/endpoints-protected', () => ({ billingSubscriptionApi: { listMine } }));
vi.mock('@/lib/api/endpoints-protected-agreements', () => ({ agreementsApi: { mine } }));
vi.mock('@/lib/api/endpoints-protected-addons', () => ({
    billingAddonApi: { listRecurringAddons }
}));

// The module keeps a private per-user cache, so a fresh userId per test isolates
// the cases without re-evaluating the module (and its import chain) every time.
let userSequence = 0;
let input = { userId: 'owner-a', cookieHeader: 'test-session' };
const response = (subscriptions: unknown[]) => ({
    ok: true,
    data: { subscriptions, deferredCourtesies: [], declinedSignups: [], expiredDeclinedSignups: [] }
});
const activeAddon = {
    addonInstanceId: '123e4567-e89b-42d3-a456-426614174001',
    slug: 'destaque-alfa',
    name: 'Destaque Alfa',
    chargeKind: 'PERIODICO',
    cycle: 'monthly',
    price: 120000,
    currency: 'ARS',
    status: 'ACTIVE',
    targetId: null,
    targetName: null,
    scopeType: 'VERTICAL_SUBSCRIPTION',
    verticals: ['accommodation'],
    nextRenewalAt: null
};

describe('hasBillingPresence', () => {
    beforeEach(() => {
        userSequence += 1;
        input = { userId: `owner-a-${userSequence}`, cookieHeader: 'test-session' };
        vi.resetAllMocks();
        vi.useFakeTimers();
        listMine.mockResolvedValue(response([]));
        mine.mockResolvedValue({ ok: true, data: { agreements: [] } });
        listRecurringAddons.mockResolvedValue({ ok: true, data: { items: [] } });
    });
    afterEach(() => vi.useRealTimers());

    it('hides accounts with both lists empty, caches for 60 seconds and then retries', async () => {
        const { hasBillingPresence } = await import('@/lib/account-billing-presence');
        expect(await hasBillingPresence(input)).toBe(false);
        expect(await hasBillingPresence(input)).toBe(false);
        expect(listMine).toHaveBeenCalledTimes(1);
        expect(listRecurringAddons).toHaveBeenCalledTimes(1);
        vi.advanceTimersByTime(60_001);
        await hasBillingPresence(input);
        expect(listMine).toHaveBeenCalledTimes(2);
        expect(listRecurringAddons).toHaveBeenCalledTimes(2);
        expect(listMine).toHaveBeenCalledWith({ cookieHeader: input.cookieHeader });
        expect(listRecurringAddons).toHaveBeenCalledWith({ cookieHeader: input.cookieHeader });
    });

    it.each([
        'ACTIVE',
        'OFFERED'
    ])('AC-3.20 counts an agreement-only account in %s', async (status) => {
        const { hasBillingPresence } = await import('@/lib/account-billing-presence');
        mine.mockResolvedValue({ ok: true, data: { agreements: [{ status }] } });
        expect(await hasBillingPresence(input)).toBe(true);
        expect(await hasBillingPresence(input)).toBe(true);
        expect(mine).toHaveBeenCalledTimes(1);
        expect(mine).toHaveBeenCalledWith({ cookieHeader: input.cookieHeader });
    });

    it('AC-3.20 a fresh SSR read replaces stale agreement presence after actions', async () => {
        const { hasBillingPresence } = await import('@/lib/account-billing-presence');
        expect(await hasBillingPresence(input)).toBe(false);
        expect(await hasBillingPresence({ ...input, agreementPresence: true })).toBe(true);
        expect(await hasBillingPresence(input)).toBe(true);
        expect(await hasBillingPresence({ ...input, agreementPresence: false })).toBe(false);
        expect(await hasBillingPresence(input)).toBe(false);
        expect(listMine).toHaveBeenCalledTimes(1);
        expect(mine).toHaveBeenCalledTimes(1);
    });

    it('AC-3.20 a failed agreement read preserves independent billing presence', async () => {
        const { hasBillingPresence } = await import('@/lib/account-billing-presence');
        mine.mockRejectedValue(new Error('offline'));
        listRecurringAddons.mockResolvedValue({ ok: true, data: { items: [activeAddon] } });
        expect(await hasBillingPresence(input)).toBe(true);
    });

    it('does not repeat a failed SSR agreement request', async () => {
        const { hasBillingPresence } = await import('@/lib/account-billing-presence');
        expect(await hasBillingPresence({ ...input, agreementPresence: null })).toBe(false);
        expect(mine).not.toHaveBeenCalled();
    });

    it('keeps a fresh SSR snapshot when an older presence read is still in flight', async () => {
        const { hasBillingPresence } = await import('@/lib/account-billing-presence');
        let complete: (value: { ok: true; data: { agreements: never[] } }) => void = () => {};
        mine.mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    complete = resolve;
                })
        );
        const oldRead = hasBillingPresence(input);
        const freshRead = hasBillingPresence({ ...input, agreementPresence: true });
        complete({ ok: true, data: { agreements: [] } });
        expect(await oldRead).toBe(false);
        expect(await freshRead).toBe(true);
        expect(await hasBillingPresence(input)).toBe(true);
    });

    it('isolates users and coalesces concurrent reads of both lists', async () => {
        const { hasBillingPresence } = await import('@/lib/account-billing-presence');
        await Promise.all([hasBillingPresence(input), hasBillingPresence(input)]);
        await hasBillingPresence({ ...input, userId: 'owner-b' });
        expect(listMine).toHaveBeenCalledTimes(2);
        expect(listRecurringAddons).toHaveBeenCalledTimes(2);
    });

    it('shows and caches an active add-on even with zero subscriptions', async () => {
        const { hasBillingPresence } = await import('@/lib/account-billing-presence');
        listRecurringAddons.mockResolvedValue({ ok: true, data: { items: [activeAddon] } });
        expect(await hasBillingPresence(input)).toBe(true);
        expect(await hasBillingPresence(input)).toBe(true);
        expect(listRecurringAddons).toHaveBeenCalledTimes(1);
        vi.advanceTimersByTime(60_001);
        listRecurringAddons.mockResolvedValue({ ok: true, data: { items: [] } });
        expect(await hasBillingPresence(input)).toBe(false);
    });

    it('keeps the account visible when the API predates the HOS-2988 fields (deploy order)', async () => {
        const { hasBillingPresence } = await import('@/lib/account-billing-presence');
        const { scopeType, verticals, nextRenewalAt, ...oldShape } = activeAddon;
        expect([scopeType, verticals, nextRenewalAt]).toHaveLength(3);
        listRecurringAddons.mockResolvedValue({ ok: true, data: { items: [oldShape] } });
        expect(await hasBillingPresence(input)).toBe(true);
    });

    it('does not count pending add-ons as active', async () => {
        const { hasBillingPresence } = await import('@/lib/account-billing-presence');
        listRecurringAddons.mockResolvedValue({
            ok: true,
            data: { items: [{ ...activeAddon, status: 'PENDING_AUTHORIZATION' }] }
        });
        expect(await hasBillingPresence(input)).toBe(false);
    });

    it('returns and caches true for a real subscription response, regardless of status', async () => {
        const { hasBillingPresence } = await import('@/lib/account-billing-presence');
        listMine.mockResolvedValue(
            response([
                {
                    id: '123e4567-e89b-42d3-a456-426614174001',
                    vertical: 'accommodation',
                    status: 'PAUSED',
                    paymentMethod: 'CARD',
                    serviceEndsAt: null,
                    graceEndsAt: null,
                    createdAt: '2026-11-01T00:00:00.000Z',
                    paidAfterCancellation: null,
                    pause: null,
                    promo: null,
                    succession: null,
                    nextCharge: null,
                    plan: {
                        slug: 'test-plan',
                        name: 'Test plan',
                        amount: 1,
                        currency: 'ARS',
                        cycle: 'monthly'
                    }
                }
            ])
        );
        expect(await hasBillingPresence(input)).toBe(true);
        expect(await hasBillingPresence(input)).toBe(true);
        expect(listMine).toHaveBeenCalledTimes(1);
        expect(listRecurringAddons).not.toHaveBeenCalled();
        vi.advanceTimersByTime(60_001);
        listMine.mockRejectedValue(new Error('offline'));
        expect(await hasBillingPresence(input)).toBe(false);
    });

    it.each([
        { ok: false, error: { status: 503 } },
        { ok: true, data: { subscriptions: [{}] } },
        null
    ])('fails closed on unsuccessful or malformed subscription reads: %j', async (result) => {
        const { hasBillingPresence } = await import('@/lib/account-billing-presence');
        listMine.mockResolvedValue(result);
        expect(await hasBillingPresence(input)).toBe(false);
        expect(listRecurringAddons).not.toHaveBeenCalled();
    });

    it.each([
        { ok: false, error: { status: 503 } },
        { ok: true, data: { items: [{}] } },
        { ok: true, data: {} },
        null
    ])('fails closed on unsuccessful or malformed add-on reads: %j', async (result) => {
        const { hasBillingPresence } = await import('@/lib/account-billing-presence');
        listRecurringAddons.mockResolvedValue(result);
        expect(await hasBillingPresence(input)).toBe(false);
    });

    it('caches a failed add-on fetch as hidden and retries after expiration', async () => {
        const { hasBillingPresence } = await import('@/lib/account-billing-presence');
        listRecurringAddons.mockRejectedValue(new Error('offline'));
        expect(await hasBillingPresence(input)).toBe(false);
        listRecurringAddons.mockResolvedValue({ ok: true, data: { items: [activeAddon] } });
        expect(await hasBillingPresence(input)).toBe(false);
        vi.advanceTimersByTime(60_001);
        expect(await hasBillingPresence(input)).toBe(true);
    });

    it('never throws on subscription failure or missing credentials', async () => {
        const { hasBillingPresence } = await import('@/lib/account-billing-presence');
        expect(await hasBillingPresence({ userId: 'guest' })).toBe(false);
        expect(await hasBillingPresence({ ...input, userId: '' })).toBe(false);
        expect(listMine).not.toHaveBeenCalled();
        expect(listRecurringAddons).not.toHaveBeenCalled();
        listMine.mockRejectedValue(new Error('offline'));
        expect(await hasBillingPresence(input)).toBe(false);
    });
});
