import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    agreementKeys,
    useAgreement,
    useAgreementEligibility,
    useAgreements
} from '@/features/billing-agreements/hooks/useAgreements';

const http = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/admin-fetch', () => ({ adminFetch: http }));
vi.mock('@/utils/logger', () => ({ adminLogger: { debug: vi.fn(), warn: vi.fn() } }));
const id = '11111111-1111-4111-8111-111111111111';
const page = {
    items: [],
    pagination: {
        page: 1,
        pageSize: 20,
        total: 0,
        totalPages: 0,
        hasNextPage: false,
        hasPreviousPage: false
    }
};
function answer(data: unknown) {
    http.mockImplementation(
        async () => new Response(JSON.stringify({ success: true, data }), { status: 200 })
    );
}
function setup() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    return { client, wrapper };
}
beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('VITE_API_URL', 'https://api.example.test');
});
afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
});

describe('agreement queries', () => {
    it('isolates filters and forwards pagination, status and search', async () => {
        answer(page);
        const { client, wrapper } = setup();
        const filters = { page: 2, pageSize: 20, status: 'OFFERED' as const, q: 'A & B' };
        const { result } = renderHook(() => useAgreements(filters), { wrapper });
        await waitFor(() => expect(result.current.isSuccess).toBe(true));
        expect(client.getQueryData(agreementKeys.list(filters))).toEqual(page);
        expect(client.getQueryData(agreementKeys.list({ page: 1 }))).toBeUndefined();
        expect(http.mock.calls[0]?.[0].url).toContain(
            'page=2&pageSize=20&status=OFFERED&q=A+%26+B'
        );
        client.clear();
    });
    it('rejects a malformed successful response', async () => {
        answer({ items: 'not a list' });
        const { wrapper, client } = setup();
        const { result } = renderHook(() => useAgreements(), { wrapper });
        await waitFor(() => expect(result.current.isError).toBe(true));
        expect(result.current.data).toBeUndefined();
        client.clear();
    });
    it('does not read detail or eligibility without an identity', () => {
        const { wrapper, client } = setup();
        renderHook(
            () => {
                useAgreement({ agreementId: '' });
                useAgreementEligibility({ userId: '' });
            },
            { wrapper }
        );
        expect(http).not.toHaveBeenCalled();
        expect(agreementKeys.detail(id)).not.toEqual(agreementKeys.eligibility(id));
        client.clear();
    });
});
