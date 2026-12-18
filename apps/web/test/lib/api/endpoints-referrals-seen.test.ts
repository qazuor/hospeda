/**
 * @file endpoints-referrals-seen.test.ts
 * @description HOS-3144: `referralsApi.markSeen` POSTs to the seen route, fails
 * closed on a malformed payload, and (as a protected mutation) drops the
 * pending-items snapshot so the `referral_updates` badge clears.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/env', async (importActual) => ({
    ...(await importActual<typeof import('@/lib/env')>()),
    getApiUrl: vi.fn(() => 'http://api.test'),
    getInternalApiUrl: vi.fn(() => undefined),
    getInternalRequestSecret: vi.fn(() => undefined)
}));

const { mockNotifyStale } = vi.hoisted(() => ({ mockNotifyStale: vi.fn() }));

vi.mock('@/lib/pending-items-cache', async (importActual) => ({
    ...(await importActual<typeof import('@/lib/pending-items-cache')>()),
    notifyPendingItemsStale: mockNotifyStale
}));

import { referralsApi } from '../../../src/lib/api/endpoints-protected-referrals';

const READ_AT = '2026-12-18T09:59:00.000Z';

describe('referralsApi.markSeen (HOS-3144)', () => {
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
        mockNotifyStale.mockReset();
        vi.stubGlobal('fetch', fetchMock);
    });
    afterEach(() => vi.unstubAllGlobals());

    it('POSTs the rendered readAt to /referrals/me/seen and returns the marker', async () => {
        // Arrange
        answer({ seenAt: '2026-12-18T10:00:00.000Z' });

        // Act
        const result = await referralsApi.markSeen({ readAt: READ_AT });

        // Assert
        expect(lastCall()[0]).toContain('/api/v1/protected/referrals/me/seen');
        expect(lastCall()[1].method).toBe('POST');
        expect(JSON.parse(String(lastCall()[1].body))).toEqual({ readAt: READ_AT });
        expect(result).toEqual({ ok: true, data: { seenAt: '2026-12-18T10:00:00.000Z' } });
    });

    it('fails closed on a malformed payload', async () => {
        answer({ seenAt: 'yesterday' });

        const result = await referralsApi.markSeen({ readAt: READ_AT });

        expect(result.ok).toBe(false);
    });

    it('invalidates the pending-items snapshot on success', async () => {
        answer({ seenAt: '2026-12-18T10:00:00.000Z' });

        await referralsApi.markSeen({ readAt: READ_AT });

        expect(mockNotifyStale).toHaveBeenCalledTimes(1);
    });
});
