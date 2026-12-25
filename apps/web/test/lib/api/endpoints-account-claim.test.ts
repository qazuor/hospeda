/**
 * HOS-354 AC-27: the claim signs the customer in with a cookie of the API's origin, which
 * the browser drops unless the request carries credentials.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { accountClaimApi } from '../../../src/lib/api/endpoints-account-claim';

describe('accountClaimApi', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('claims with credentials, so the browser keeps the new session', async () => {
        const fetchMock = vi.fn(
            async (_url: string, _init?: RequestInit) =>
                new Response(
                    JSON.stringify({ success: true, data: { listings: [], signedIn: true } }),
                    { status: 200, headers: { 'content-type': 'application/json' } }
                )
        );
        vi.stubGlobal('fetch', fetchMock);

        const result = await accountClaimApi.claim({
            token: 'A'.repeat(43),
            password: 'Example123!',
            acceptTerms: true
        });

        expect(result.ok).toBe(true);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(fetchMock.mock.calls[0]?.[1]?.credentials).toBe('include');
    });
});
