import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { usePrivatePlans } from '@/features/billing-agreements/hooks/usePrivatePlans';

const fetchApi = vi.hoisted(() => vi.fn(async () => ({ data: { plans: [] } })));
vi.mock('@/lib/api/client', () => ({ fetchApi }));

describe('private plan catalog read', () => {
    it('rereads on mount even over an answer the cache still considers fresh', async () => {
        const client = new QueryClient({
            defaultOptions: { queries: { staleTime: Number.POSITIVE_INFINITY, retry: false } }
        });
        client.setQueryData(['agreement-private-plans', 'list', undefined], { plans: [] });
        renderHook(() => usePrivatePlans(), {
            wrapper: ({ children }: { children: ReactNode }) => (
                <QueryClientProvider client={client}>{children}</QueryClientProvider>
            )
        });
        await waitFor(() => expect(fetchApi).toHaveBeenCalledOnce());
    });
});
