import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { useIntegrationDeliveries } from '@/features/integrations/hooks/useIntegrations';

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ fetchApi: request }));

it.each([
    null,
    'fixture-client'
])('filters deliveries by status with client %s', async (clientId) => {
    request
        .mockClear()
        .mockResolvedValue({ data: { data: { items: [], pagination: { total: 0 } } } });
    const client = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    renderHook(
        () => useIntegrationDeliveries({ clientId, status: 'dead', page: 1, pageSize: 20 }),
        { wrapper }
    );
    await waitFor(() => expect(request).toHaveBeenCalledOnce());
    const url = new URL(request.mock.calls[0]?.[0].path, 'https://fixture.example');
    expect(url.searchParams.get('status')).toBe('dead');
    expect(url.searchParams.get('clientId')).toBe(clientId);
});
