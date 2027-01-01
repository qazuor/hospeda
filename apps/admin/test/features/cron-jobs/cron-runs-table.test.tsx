import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    RouterProvider
} from '@tanstack/react-router';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { CronJobCard } from '@/features/cron-jobs/components/CronJobCard';
import { fetchApi } from '@/lib/api/client';
import { Route } from '@/routes/_authed/plataforma/corridas';

vi.unmock('@tanstack/react-router');
vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));
vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children }: { readonly children: React.ReactNode }) => children
}));

const job = {
    name: 'cleanup',
    displayName: 'Limpieza',
    description: 'Limpieza periódica',
    category: 'system',
    enabled: true,
    schedule: '0 * * * *',
    scheduleHuman: 'Cada hora',
    lastRun: null,
    nextRunAt: null
} as const;
const run = {
    id: '8bddaf3b-a558-4deb-9acf-9dd1cfdd98a1',
    jobName: job.name,
    status: 'failed',
    executionMode: 'manual',
    dryRun: false,
    startedAt: '2026-04-01T12:00:00Z',
    durationMs: 123,
    processed: 7
};

function mount(start = '/plataforma/corridas') {
    const root = createRootRoute();
    const parent = createRoute({ getParentRoute: () => root, id: '_authed' });
    const list = Route.update({
        getParentRoute: () => parent,
        path: '/plataforma/corridas',
        beforeLoad: () => {}
    } as Parameters<typeof Route.update>[0]);
    const card = createRoute({
        getParentRoute: () => parent,
        path: '/plataforma/tareas',
        component: () => <CronJobCard job={job} />
    });
    const history = createMemoryHistory({ initialEntries: [start] });
    const router = createRouter({
        routeTree: root.addChildren([parent.addChildren([list, card])]),
        history
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return {
        history,
        ...render(
            <QueryClientProvider client={client}>
                <RouterProvider router={router as never} />
            </QueryClientProvider>
        )
    };
}

function mockRuns(read: () => unknown) {
    vi.mocked(fetchApi).mockImplementation(async ({ path }) => {
        if (path === '/api/v1/admin/cron')
            return { status: 200, data: { success: true, data: { jobs: [job] } } };
        return { status: 200, data: await read() };
    });
}

beforeEach(() => {
    vi.mocked(fetchApi).mockReset();
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});

it('opens the card history and adapts the flat page, preserving filters in the URL', async () => {
    mockRuns(() => ({ items: [run], page: 1, pageSize: 50, total: 55 }));
    const { history } = mount('/plataforma/tareas');
    const link = await screen.findByRole('link', { name: 'Ver historial' });
    expect(link).toHaveAttribute('href', '/plataforma/corridas?jobName=cleanup');
    fireEvent.click(link);
    const row = within((await screen.findAllByRole('row'))[1]);
    for (const copy of ['Limpieza', 'Fallida', 'Manual', '123 ms', '7'])
        expect(row.getByText(copy)).toBeVisible();
    expect(row.getByText(/9:00/)).toBeVisible();
    expect(screen.getByText(/60 días.*180/)).toBeVisible();
    expect(screen.getByRole('button', { name: /siguiente/i })).toBeEnabled();
    fireEvent.change(screen.getByRole('combobox', { name: 'Estado' }), {
        target: { value: 'failed' }
    });
    await waitFor(() => expect(history.location.search).toContain('status=failed'));
    fireEvent.change(screen.getByRole('combobox', { name: 'Modo' }), {
        target: { value: 'manual' }
    });
    await waitFor(() => expect(history.location.search).toContain('executionMode=manual'));
    fireEvent.change(screen.getByLabelText('Hasta'), { target: { value: '2026-04-01' } });
    await waitFor(() => expect(history.location.search).toContain('toDate=2026-04-01'));
    expect(history.location.search).toContain('jobName=cleanup');
    await waitFor(() =>
        expect(fetchApi).toHaveBeenLastCalledWith(
            expect.objectContaining({
                path: expect.stringContaining('toDate=2026-04-01T23%3A59%3A59.999-03%3A00')
            })
        )
    );
});

it('distinguishes loading, empty and failure', async () => {
    let resolve = (_value: unknown) => {};
    const pending = new Promise<unknown>((done) => {
        resolve = done;
    });
    mockRuns(() => pending);
    const view = mount();
    expect(await screen.findByRole('status')).toBeVisible();
    resolve({ items: [], total: 0, page: 1, pageSize: 50 });
    expect(await screen.findByText('No hay corridas registradas')).toBeVisible();
    view.unmount();
    mockRuns(() => Promise.reject(new Error('offline')));
    mount();
    expect(await screen.findByRole('alert')).toBeVisible();
});
