/**
 * @file endpoints-protected-provider-contact.test.ts
 * @description HOS-920 (delivered by HOS-2187): the provider contact tap is sent with
 * `fetch` keepalive and the session cookie, so following the link (same-tab navigation,
 * `tel:`/`mailto:` hand-off) cannot cancel it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/env', async (importActual) => ({
    ...(await importActual<typeof import('@/lib/env')>()),
    getApiUrl: vi.fn(() => 'http://api.test'),
    getInternalApiUrl: vi.fn(() => undefined),
    getInternalRequestSecret: vi.fn(() => undefined)
}));

import { hostTradesApi } from '../../../src/lib/api/endpoints-protected';

describe('hostTradesApi.recordContactClick', () => {
    const fetchMock = vi.fn();
    beforeEach(() => {
        fetchMock.mockReset();
        fetchMock.mockResolvedValue({
            ok: true,
            json: async () => ({ success: true, data: { accepted: true } })
        });
        vi.stubGlobal('fetch', fetchMock);
    });
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('POSTs to the provider contact-click route with keepalive and credentials', async () => {
        await hostTradesApi.recordContactClick({ id: '550e8400-e29b-41d4-a716-446655440000' });

        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toContain(
            '/api/v1/protected/host-trades/550e8400-e29b-41d4-a716-446655440000/contact-click'
        );
        expect(init.method).toBe('POST');
        expect(init.keepalive).toBe(true);
        expect(init.credentials).toBe('include');
    });

    it('does not set keepalive for ordinary protected POSTs', async () => {
        const { apiClient } = await import('../../../src/lib/api/client');

        await apiClient.postProtected({ path: '/api/v1/protected/x' });

        expect((fetchMock.mock.calls[0] as [string, RequestInit])[1].keepalive).toBeUndefined();
    });
});
