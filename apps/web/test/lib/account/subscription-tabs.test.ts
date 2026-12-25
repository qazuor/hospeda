/**
 * @file subscription-tabs.test.ts
 * @description HOS-2713: which tabs of Mi suscripción an account sees.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { listReceipts } = vi.hoisted(() => ({ listReceipts: vi.fn() }));
vi.mock('@/lib/api/endpoints-protected', () => ({ billingSubscriptionApi: { listReceipts } }));

import { readHasReceipts, resolveSubscriptionTabVisibility } from '@/lib/account/subscription-tabs';

describe('resolveSubscriptionTabVisibility', () => {
    it('shows both extra tabs with billing presence, even when no receipt was read', () => {
        expect(
            resolveSubscriptionTabVisibility({ billingPresence: true, hasReceipts: false })
        ).toEqual({ showAddons: true, showReceipts: true });
    });

    it('lets an ex-subscriber with receipts see Recibos but not Complementos', () => {
        expect(
            resolveSubscriptionTabVisibility({ billingPresence: false, hasReceipts: true })
        ).toEqual({ showAddons: false, showReceipts: true });
    });

    it('HOS-3206 shows Complementos, never Recibos, for a trial-only owner', () => {
        expect(
            resolveSubscriptionTabVisibility({
                billingPresence: false,
                canOpenAddonStore: true,
                hasReceipts: false
            })
        ).toEqual({ showAddons: true, showReceipts: false });
    });

    it('shows no extra tab, so no bar, for an account with neither', () => {
        expect(
            resolveSubscriptionTabVisibility({ billingPresence: false, hasReceipts: false })
        ).toEqual({ showAddons: false, showReceipts: false });
    });
});

describe('readHasReceipts', () => {
    beforeEach(() => vi.resetAllMocks());

    it('is true when the list has a receipt', async () => {
        listReceipts.mockResolvedValue({ ok: true, data: { receipts: [{ id: 'r' }] } });
        expect(await readHasReceipts({ cookieHeader: 'c' })).toBe(true);
        expect(listReceipts).toHaveBeenCalledWith({ cookieHeader: 'c' });
    });

    it('is false for an empty list', async () => {
        listReceipts.mockResolvedValue({ ok: true, data: { receipts: [] } });
        expect(await readHasReceipts({ cookieHeader: 'c' })).toBe(false);
    });

    it('is false, without throwing, when the read answers an error', async () => {
        listReceipts.mockResolvedValue({ ok: false, error: { status: 500 } });
        expect(await readHasReceipts({ cookieHeader: 'c' })).toBe(false);
    });

    it('is false, without throwing, when the read rejects', async () => {
        listReceipts.mockRejectedValue(new Error('offline'));
        expect(await readHasReceipts({ cookieHeader: 'c' })).toBe(false);
    });
});
