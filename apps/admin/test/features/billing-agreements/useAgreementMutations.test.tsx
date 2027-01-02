import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useAgreementMutations } from '@/features/billing-agreements/hooks/useAgreementMutations';
import { agreementKeys } from '@/features/billing-agreements/hooks/useAgreements';

const http = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/admin-fetch', () => ({ adminFetch: http }));
beforeEach(() => {
    vi.stubEnv('VITE_API_URL', 'https://api.example.test');
    http.mockReset();
});
function setup() {
    const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    client.setQueryData(agreementKeys.detail('agreement'), {});
    client.setQueryData(agreementKeys.list({}), {});
    const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    return {
        client,
        ...renderHook(() => useAgreementMutations({ agreementId: 'agreement' }), { wrapper })
    };
}

/** Recovered from ffbf59b700's useAgreements.test.tsx, keeping only consumed mutations. */
describe('agreement detail mutations', () => {
    it('withdraw invalidates both list and detail, also when it is refused', async () => {
        http.mockResolvedValue(new Response(JSON.stringify({ error: {} }), { status: 409 }));
        const { client, result } = setup();
        await act(async () => {
            await expect(result.current.withdraw.mutateAsync()).rejects.toThrow();
        });
        expect(client.getQueryState(agreementKeys.detail('agreement'))?.isInvalidated).toBe(true);
        expect(client.getQueryState(agreementKeys.list({}))?.isInvalidated).toBe(true);
        client.clear();
    });
    it.each([
        'claimLink',
        'revokeLink'
    ] as const)('%s invalidates both list and detail', async (name) => {
        http.mockResolvedValue(
            name === 'revokeLink'
                ? new Response(null, { status: 204 })
                : new Response(JSON.stringify({ success: true, data: { accepted: true } }), {
                      status: 202
                  })
        );
        const { client, result } = setup();
        await act(async () => {
            await result.current[name].mutateAsync();
        });
        expect(client.getQueryState(agreementKeys.detail('agreement'))?.isInvalidated).toBe(true);
        expect(client.getQueryState(agreementKeys.list({}))?.isInvalidated).toBe(true);
        client.clear();
    });
    it.each([
        'claimLink',
        'revokeLink',
        'issueLink'
    ] as const)('%s leaves its refusal to the block that fired it', async (name) => {
        http.mockResolvedValue(new Response(JSON.stringify({ error: {} }), { status: 403 }));
        const { client, result } = setup();
        await act(async () => {
            const act =
                name === 'issueLink'
                    ? result.current.issueLink.mutateAsync({ locale: 'es', onIssued: vi.fn() })
                    : result.current[name].mutateAsync();
            await expect(act).rejects.toThrow();
        });
        // `createAdminQueryClient` skips its global notice on exactly this mark.
        expect(client.getMutationCache().getAll()[0]?.meta).toEqual({ errorNotice: 'silent' });
        client.clear();
    });
    it('delivers the URL once, returns void and invalidates reads', async () => {
        const link = {
            url: 'https://example.test/en/acuerdo/#t=test-only',
            expiresAt: '2027-02-01T12:00:00.000Z',
            locale: 'en' as const
        };
        http.mockResolvedValue(
            new Response(JSON.stringify({ success: true, data: link }), { status: 201 })
        );
        const { client, result } = setup();
        const onIssued = vi.fn();
        await act(async () => {
            expect(
                await result.current.issueLink.mutateAsync({ locale: 'en', onIssued })
            ).toBeUndefined();
        });
        expect(onIssued).toHaveBeenCalledExactlyOnceWith(link);
        expect(result.current.issueLink.data).toBeUndefined();
        expect(
            JSON.stringify(
                client
                    .getMutationCache()
                    .getAll()
                    .map((entry) => entry.state)
            )
        ).not.toContain(link.url);
        expect(client.getQueryState(agreementKeys.detail('agreement'))?.isInvalidated).toBe(true);
        client.clear();
    });
    it('does not deliver an invalid response', async () => {
        http.mockResolvedValue(
            new Response(JSON.stringify({ success: true, data: { url: 'invalid' } }), {
                status: 201
            })
        );
        const { client, result } = setup();
        const onIssued = vi.fn();
        await act(async () => {
            await expect(
                result.current.issueLink.mutateAsync({ locale: 'es', onIssued })
            ).rejects.toThrow();
        });
        expect(onIssued).not.toHaveBeenCalled();
        client.clear();
    });
});
