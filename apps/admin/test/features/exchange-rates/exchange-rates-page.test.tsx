import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/ui/ToastProvider';
import { RateHistoryView } from '@/features/exchange-rates/components/RateHistoryView';
import { fetchApi } from '@/lib/api/client';
import { Route } from '@/routes/_authed/clientes/cotizaciones';

vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));
vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children }: { readonly children: ReactNode }) => children
}));

it('offers a retry when the current rates fail and shows the manual rate after retrying', async () => {
    let attempts = 0;
    vi.mocked(fetchApi).mockImplementation(async ({ path }) => {
        if (path.endsWith('/config'))
            return { data: { data: {} } } as Awaited<ReturnType<typeof fetchApi>>;
        if (++attempts === 1) throw new Error('Offline');
        return {
            data: {
                success: true,
                data: {
                    items: [
                        {
                            id: '7b60b17e-4599-4b41-a3b9-c877fab7f473',
                            fromCurrency: 'USD',
                            toCurrency: 'ARS',
                            rate: 1234,
                            inverseRate: 1 / 1234,
                            rateType: 'oficial',
                            source: 'manual',
                            isManualOverride: true,
                            fetchedAt: '2025-01-01',
                            createdAt: '2025-01-01',
                            updatedAt: '2025-01-01'
                        }
                    ],
                    pagination: {
                        page: 1,
                        pageSize: 50,
                        total: 1,
                        totalPages: 1,
                        hasNextPage: false,
                        hasPreviousPage: false
                    }
                }
            }
        } as Awaited<ReturnType<typeof fetchApi>>;
    });
    const Page = Route.options.component;
    if (!Page) throw new Error('Missing page');
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
        <QueryClientProvider client={client}>
            <ToastProvider>
                <Page />
            </ToastProvider>
        </QueryClientProvider>
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByText('1 resultado')).toBeVisible();
    for (const header of screen.getAllByRole('columnheader')) {
        expect(within(header).queryByRole('button')).not.toBeInTheDocument();
    }
    expect(attempts).toBe(2);
});

it('loads and displays older rates when clicking Next in history', async () => {
    const requestedPages: string[] = [];
    vi.mocked(fetchApi).mockImplementation(async ({ path }) => {
        const page = new URLSearchParams(path.split('?')[1]).get('page') ?? '';
        requestedPages.push(page);
        const first = page === '1';
        return {
            data: {
                success: true,
                data: {
                    items: [
                        {
                            id: '7b60b17e-4599-4b41-a3b9-c877fab7f473',
                            fromCurrency: first ? 'USD' : 'BRL',
                            toCurrency: 'ARS',
                            rate: 1234,
                            inverseRate: 1 / 1234,
                            rateType: 'oficial',
                            source: 'manual',
                            isManualOverride: true,
                            fetchedAt: first ? '2025-01-02' : '2025-01-01',
                            createdAt: '2025-01-01',
                            updatedAt: '2025-01-01'
                        }
                    ],
                    pagination: {
                        page: Number(page),
                        pageSize: 50,
                        total: 51,
                        totalPages: 2,
                        hasNextPage: first,
                        hasPreviousPage: !first
                    }
                }
            }
        } as Awaited<ReturnType<typeof fetchApi>>;
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
        <QueryClientProvider client={client}>
            <RateHistoryView />
        </QueryClientProvider>
    );
    expect(await screen.findByRole('row', { name: /USD.*ARS/ })).toBeVisible();
    expect(screen.getByText('Página 1 de 2')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Siguiente' }));
    expect(await screen.findByRole('row', { name: /BRL.*ARS/ })).toBeVisible();
    expect(screen.queryByRole('row', { name: /USD.*ARS/ })).not.toBeInTheDocument();
    expect(screen.getByText('Página 2 de 2')).toBeVisible();
    expect(requestedPages).toEqual(['1', '2']);
});

it('says which manual rate is about to be deleted, without its id', async () => {
    const rateId = '7b60b17e-4599-4b41-a3b9-c877fab7f473';
    vi.mocked(fetchApi).mockImplementation(async ({ path }) => {
        if (path.endsWith('/config'))
            return { data: { data: {} } } as Awaited<ReturnType<typeof fetchApi>>;
        return {
            data: {
                success: true,
                data: {
                    items: [
                        {
                            id: rateId,
                            fromCurrency: 'USD',
                            toCurrency: 'ARS',
                            rate: 1234,
                            inverseRate: 1 / 1234,
                            rateType: 'oficial',
                            source: 'manual',
                            isManualOverride: true,
                            fetchedAt: '2025-01-01',
                            createdAt: '2025-01-01',
                            updatedAt: '2025-01-01'
                        }
                    ],
                    pagination: {
                        page: 1,
                        pageSize: 50,
                        total: 1,
                        totalPages: 1,
                        hasNextPage: false,
                        hasPreviousPage: false
                    }
                }
            }
        } as Awaited<ReturnType<typeof fetchApi>>;
    });
    const Page = Route.options.component;
    if (!Page) throw new Error('Missing page');
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
        <QueryClientProvider client={client}>
            <ToastProvider>
                <Page />
            </ToastProvider>
        </QueryClientProvider>
    );
    fireEvent.click(await screen.findByRole('button', { name: /eliminar/i }));
    const subject = within(screen.getByRole('alertdialog')).getByTestId('confirm-subject');
    expect(subject).toHaveTextContent(/USD → ARS · .* · 1234/);
    expect(subject).not.toHaveTextContent(rateId);
});
