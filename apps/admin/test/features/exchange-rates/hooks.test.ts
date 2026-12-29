// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import {
    useExchangeRateHistoryQuery,
    useExchangeRatesQuery
} from '@/features/exchange-rates/hooks';
import { fetchApi } from '@/lib/api/client';

vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));

it.each([
    ['current', () => useExchangeRatesQuery({ page: 2, pageSize: 25 }), ''],
    ['history', () => useExchangeRateHistoryQuery({ page: 2, pageSize: 25 }), '/history']
] as const)('reads the paginated %s response', async (_label, useRates, suffix) => {
    const pagination = {
        page: 2,
        pageSize: 25,
        total: 26,
        totalPages: 2,
        hasNextPage: false,
        hasPreviousPage: true
    };
    vi.mocked(fetchApi).mockResolvedValueOnce({
        data: { success: true, data: { items: [], pagination } }
    } as Awaited<ReturnType<typeof fetchApi>>);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(useRates, {
        wrapper: ({ children }: { readonly children: ReactNode }) =>
            createElement(QueryClientProvider, { client }, children)
    });
    await waitFor(() => expect(result.current.data).toEqual({ items: [], pagination }));
    expect(fetchApi).toHaveBeenCalledWith({
        path: `/api/v1/admin/exchange-rates${suffix}?page=2&pageSize=25`
    });
});
