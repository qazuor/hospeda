import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, renderHook, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { useIntegrationDeliveries } from '@/features/integrations/hooks/useIntegrations';
import { Route } from '@/routes/_authed/plataforma/integraciones';
import { mountListRoute } from '../mount-list-route';

const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ fetchApi: request }));
vi.unmock('@tanstack/react-router');
vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children }: { children: ReactNode }) => <>{children}</>
}));
vi.mock('@/components/auth/PermissionGate', () => ({
    PermissionGate: ({ children }: { children: ReactNode }) => <>{children}</>
}));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ addToast: vi.fn() }) }));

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

it('opens global deliveries from the URL and requeues exactly the selected row', async () => {
    const items = ['first-delivery', 'second-delivery'].map((id, index) => ({
        id,
        status: 'dead',
        client: { id: `client-${index}`, name: `Client ${index}`, slug: `client-${index}` },
        event: { type: 'fixture.event', seq: index + 1 },
        attempts: 3,
        nextAttemptAt: '2026-01-01T00:00:00Z'
    }));
    request.mockReset().mockImplementation(async ({ method }: { method?: string }) => ({
        data: {
            data:
                method === 'POST'
                    ? { requeued: 1 }
                    : { items, pagination: { total: 2, totalPages: 1, page: 1 } }
        }
    }));
    const client = new QueryClient();
    const Page = Route.options.component!;
    const { validateSearch } = Route.options;
    if (typeof validateSearch !== 'function') throw new Error('Missing route search validator');
    const path = '/plataforma/integraciones/';
    const history = mountListRoute({
        path,
        url: `${path}?solapa=entregas&estado=dead`,
        validateSearch,
        component: () => (
            <QueryClientProvider client={client}>
                <Page />
            </QueryClientProvider>
        )
    });
    const status = await screen.findByTestId('integration-delivery-status');
    expect(status).toHaveValue('dead');
    expect(screen.getByRole('tab', { name: 'admin-integrations.tabs.deliveries' })).toHaveAttribute(
        'aria-selected',
        'true'
    );
    expect(
        await screen.findByRole('columnheader', {
            name: 'admin-integrations.deliveries.columns.client'
        })
    ).toBeInTheDocument();
    expect(screen.queryByTestId('integration-requeue-all-failed')).not.toBeInTheDocument();
    expect(screen.queryByTestId('integration-requeue-all-dead')).not.toBeInTheDocument();

    const link = await screen.findByRole('link', { name: 'Client 1' });
    expect(link).toHaveAttribute('href', '/plataforma/integraciones/client-1');
    const row = screen.getByRole('row', { name: /Client 1/ });
    fireEvent.click(within(row).getByTestId('integration-requeue-row'));
    await waitFor(() =>
        expect(request.mock.calls.filter(([input]) => input.method === 'POST')).toEqual([
            [
                {
                    path: '/api/v1/admin/integrations/deliveries/requeue',
                    method: 'POST',
                    body: { ids: ['second-delivery'] }
                }
            ]
        ])
    );

    fireEvent.change(status, { target: { value: 'failed' } });
    await waitFor(() => expect(history.location.search).toBe('?solapa=entregas&estado=failed'));
    await waitFor(() =>
        expect(request).toHaveBeenCalledWith({
            path: expect.stringMatching(/\bstatus=failed$/)
        })
    );
});
