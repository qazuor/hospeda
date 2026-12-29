import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { useAllianceLeadsQuery } from '@/features/alliance-leads/hooks/useAllianceLeads';

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ fetchApi: request }));

it('sends the unresolved flag on page one without mixing it with a status', async () => {
    request.mockResolvedValue({ data: { data: { items: [], pagination: { total: 0 } } } });
    const client = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    renderHook(() => useAllianceLeadsQuery({ page: 1, pageSize: 20, unresolved: true }), {
        wrapper
    });
    await waitFor(() => expect(request).toHaveBeenCalledOnce());
    const url = new URL(request.mock.calls[0]?.[0].path, 'https://fixture.example');
    expect(url.searchParams.get('unresolved')).toBe('true');
    expect(url.searchParams.get('page')).toBe('1');
    expect(url.searchParams.has('status')).toBe(false);
});
