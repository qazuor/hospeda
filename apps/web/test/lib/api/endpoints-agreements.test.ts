import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/env', async (importActual) => ({
    ...(await importActual<typeof import('@/lib/env')>()),
    getApiUrl: () => 'http://api.test',
    getInternalApiUrl: () => undefined,
    getInternalRequestSecret: () => undefined
}));

import { agreementsApi } from '../../../src/lib/api/endpoints-protected-agreements';
import { agreementLinksApi } from '../../../src/lib/api/endpoints-public-agreement-links';

const token = 'private-bearer-token';
const fetchMock = vi.fn();
const answer = (data: unknown) =>
    fetchMock.mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({ success: true, data })
    });
beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe('agreement endpoint clients', () => {
    it.each([
        'resolve',
        'authorize'
    ] as const)('sends the %s token only in the POST body', async (operation) => {
        answer({});
        await agreementLinksApi[operation]({ token });
        expect(fetchMock).toHaveBeenCalledTimes(1);
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toBe(`http://api.test/api/v1/public/billing/agreement-links/${operation}`);
        expect(url).not.toContain(token);
        expect(init.method).toBe('POST');
        expect(JSON.parse(String(init.body))).toEqual({ token });
        expect(JSON.stringify(init.headers)).not.toContain(token);
    });

    it('reads mine and validates the response', async () => {
        answer({ agreements: [] });
        expect(await agreementsApi.mine()).toEqual({ ok: true, data: { agreements: [] } });
        expect(fetchMock.mock.calls[0]?.[0]).toBe(
            'http://api.test/api/v1/protected/billing/agreements/mine'
        );
        answer({ agreements: 'invalid' });
        expect(await agreementsApi.mine()).toMatchObject({
            ok: false,
            error: { code: 'INVALID_RESPONSE' }
        });
    });

    it('authorizes through the session with only version and optional email in the body', async () => {
        answer({
            payerSubscriptionId: '00000000-0000-4000-8000-000000000001',
            checkoutUrl: 'https://example.test/checkout',
            reused: false,
            declaredPayerEmailMasked: null
        });
        const result = await agreementsApi.authorize({
            agreementId: 'agreement-id',
            versionId: 'version-id',
            payerEmail: 'payer@example.test'
        });
        expect(result.ok).toBe(true);
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toBe(
            'http://api.test/api/v1/protected/billing/agreements/agreement-id/authorize'
        );
        expect(init.credentials).toBe('include');
        expect(JSON.parse(String(init.body))).toEqual({
            versionId: 'version-id',
            payerEmail: 'payer@example.test'
        });
    });
});
