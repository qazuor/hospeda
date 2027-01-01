import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { useAgreementCustomerLookup } from '@/features/billing-agreements/hooks/useAgreementCustomerLookup';

const http = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/admin-fetch', () => ({ adminFetch: http }));
afterEach(() => {
    http.mockReset();
    vi.unstubAllEnvs();
});
it('only looks up an email, never creates an account or offer on exit', async () => {
    vi.stubEnv('VITE_API_URL', 'https://api.example.test');
    http.mockResolvedValue(new Response(JSON.stringify({ success: true, data: { found: false } })));
    const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const hook = renderHook(useAgreementCustomerLookup, { wrapper });
    await act(async () => {
        expect(await hook.result.current.mutateAsync({ email: 'guest@example.com' })).toEqual({
            found: false
        });
    });
    hook.unmount();
    expect(http).toHaveBeenCalledTimes(1);
    expect(http.mock.calls[0]?.[0]).toMatchObject({
        url: 'https://api.example.test/api/v1/admin/billing/agreements/customers/lookup',
        init: { method: 'POST', body: JSON.stringify({ email: 'guest@example.com' }) }
    });
    expect(client.getMutationCache().getAll()[0]?.meta).toEqual({ errorNotice: 'silent' });
    client.clear();
});
