import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    RouterProvider
} from '@tanstack/react-router';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { fetchApi } from '@/lib/api/client';
import { Route } from '@/routes/_authed/comunicacion/correos';

vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));
vi.unmock('@tanstack/react-router');
vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children }: { children: React.ReactNode }) => children
}));
vi.mock('@/hooks/use-user-permissions', () => ({ useHasPermission: () => false }));
vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({ locale: 'es', t: (key: string) => key.split('.').at(-1) })
}));

function mount(search = '') {
    const root = createRootRoute();
    const authed = createRoute({ getParentRoute: () => root, id: '_authed' });
    const list = Route.update({
        getParentRoute: () => authed,
        path: '/comunicacion/correos/',
        beforeLoad: () => {}
    } as Parameters<typeof Route.update>[0]);
    const history = createMemoryHistory({ initialEntries: [`/comunicacion/correos/${search}`] });
    const router = createRouter({
        routeTree: root.addChildren([authed.addChildren([list])]),
        history
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
        <QueryClientProvider client={client}>
            <RouterProvider router={router as never} />
        </QueryClientProvider>
    );
    return history;
}

function response(subjects: string[], page = 1) {
    return {
        status: 200,
        data: {
            data: {
                items: subjects.map((subject) => ({
                    id: subject,
                    subject,
                    recipientCount: 1,
                    createdAt: '2026-12-01T10:00:00Z'
                })),
                pagination: { page, pageSize: 25, totalPages: 2, total: 26 }
            }
        }
    };
}

beforeEach(() => vi.mocked(fetchApi).mockReset());

it('retains and disables the old rows until the next page arrives', async () => {
    let resolvePage: (value: ReturnType<typeof response>) => void = () => {};
    vi.mocked(fetchApi)
        .mockResolvedValueOnce(response(['First subject']))
        .mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    resolvePage = resolve;
                })
        );
    const history = mount();
    expect(await screen.findByText('First subject')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'next' }));
    await waitFor(() => expect(fetchApi).toHaveBeenCalledTimes(2));
    expect(history.location.search).toContain('page=2');
    expect(screen.getByText('First subject')).toBeVisible();
    expect(screen.getByRole('button', { name: 'view' })).toBeDisabled();
    expect(screen.getByRole('row', { name: /First subject/ })).toHaveClass('opacity-50');
    resolvePage(response(['Second subject'], 2));
    expect(await screen.findByText('Second subject')).toBeVisible();
    expect(screen.queryByText('First subject')).not.toBeInTheDocument();
});

it('clears URL search and restores the unfiltered table from filtered empty', async () => {
    vi.mocked(fetchApi)
        .mockResolvedValueOnce(response([]))
        .mockResolvedValueOnce(response(['All subjects']));
    const history = mount('?search=missing&page=3&pageSize=10');
    expect(await screen.findByText('emptySearch')).toBeVisible();
    expect(screen.getByRole('searchbox')).toHaveValue('missing');
    fireEvent.click(screen.getByRole('button', { name: 'clearFilters' }));
    expect(await screen.findByText('All subjects')).toBeVisible();
    expect(screen.getByRole('searchbox')).toHaveValue('');
    expect(new URLSearchParams(history.location.search).get('search')).toBeNull();
    expect(new URLSearchParams(history.location.search).get('pageSize')).toBe('10');
    expect(vi.mocked(fetchApi).mock.lastCall?.[0].path).toContain('page=1');
});

it('keeps what is being typed when its own search reaches the address', async () => {
    vi.mocked(fetchApi).mockResolvedValue(response(['A subject']));
    const history = mount();
    await screen.findByText('A subject');
    const box = screen.getByRole('searchbox');

    fireEvent.change(box, { target: { value: 'hola ' } });
    await waitFor(() => expect(history.location.search).toContain('search=hola'));
    await waitFor(() => expect(vi.mocked(fetchApi).mock.lastCall?.[0].path).toContain('hola'));
    expect(box).toHaveValue('hola ');

    // An address that did not come from typing still replaces the text.
    history.back();
    await waitFor(() => expect(box).toHaveValue(''));
    history.forward();
    await waitFor(() => expect(box).toHaveValue('hola'));
});
