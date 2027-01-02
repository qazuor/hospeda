import { CalendarSyncStatusEnum, OccupancySourceEnum } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    RouterProvider
} from '@tanstack/react-router';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { calendarReason } from '@/features/calendar-connections/error-labels';
import { fetchApi } from '@/lib/api/client';
import { Route } from '@/routes/_authed/plataforma/calendarios';

vi.unmock('@tanstack/react-router');
vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));
vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children }: { readonly children: React.ReactNode }) => children
}));

const row = {
    id: '8bddaf3b-a558-4deb-9acf-9dd1cfdd98a1',
    accommodationId: '8bddaf3b-a558-4deb-9acf-9dd1cfdd98a2',
    ownerId: '8bddaf3b-a558-4deb-9acf-9dd1cfdd98a3',
    accommodationName: 'Casa del río',
    accommodationSlug: 'casa-del-rio',
    provider: OccupancySourceEnum.BOOKING,
    status: CalendarSyncStatusEnum.ERROR,
    isActive: true,
    lastSyncAt: '2026-04-01T12:00:00Z',
    lastErrorMessage: 'The feed responded with HTTP 404'
};

function page(items: readonly (typeof row)[] = [row]) {
    return {
        status: 200,
        data: {
            items,
            pagination: {
                page: 1,
                pageSize: 25,
                total: items.length,
                totalPages: 1,
                hasNextPage: false,
                hasPreviousPage: false
            }
        }
    };
}

function mount(search = '') {
    const root = createRootRoute();
    const parent = createRoute({ getParentRoute: () => root, id: '_authed' });
    const list = Route.update({
        getParentRoute: () => parent,
        path: '/plataforma/calendarios',
        beforeLoad: () => {}
    } as Parameters<typeof Route.update>[0]);
    const accommodation = createRoute({
        getParentRoute: () => parent,
        path: '/catalogo/alojamientos/$id'
    });
    const user = createRoute({ getParentRoute: () => parent, path: '/clientes/usuarios/$id' });
    const history = createMemoryHistory({ initialEntries: [`/plataforma/calendarios${search}`] });
    const router = createRouter({
        routeTree: root.addChildren([parent.addChildren([list, accommodation, user])]),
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

beforeEach(() => {
    vi.mocked(fetchApi).mockReset();
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});

function deferred<T>() {
    let resolve = (_value: T) => {};
    const promise = new Promise<T>((done) => {
        resolve = done;
    });
    return { promise, resolve };
}

it('opens on failed calendars with the accommodation, provider, run and reason, and writes filters to the URL', async () => {
    vi.mocked(fetchApi).mockResolvedValue(page());
    const { history } = mount();
    const link = await screen.findByRole('link', { name: 'Casa del río' });
    expect(link).toHaveAttribute('href', `/catalogo/alojamientos/${row.accommodationId}`);
    const cells = within(screen.getAllByRole('row')[1]);
    expect(cells.getByText('Booking')).toBeVisible();
    expect(cells.getByText(/9:00/)).toBeVisible();
    expect(cells.getByText('El calendario respondió con un error (HTTP 404)')).toBeVisible();
    expect(cells.queryByText(row.lastErrorMessage)).not.toBeInTheDocument();
    expect(fetchApi).toHaveBeenCalledWith(
        expect.objectContaining({ path: expect.stringContaining('status=ERROR') })
    );
    fireEvent.change(screen.getByRole('combobox', { name: 'Estado' }), {
        target: { value: 'all' }
    });
    await waitFor(() => expect(history.location.search).toContain('status=all'));
    fireEvent.change(screen.getByRole('combobox', { name: 'Proveedor' }), {
        target: { value: 'BOOKING' }
    });
    await waitFor(() => expect(history.location.search).toContain('provider=BOOKING'));
});

it('distinguishes pending, empty and load errors', async () => {
    const response = deferred<ReturnType<typeof page>>();
    vi.mocked(fetchApi)
        .mockReturnValueOnce(response.promise)
        .mockRejectedValueOnce(new Error('offline'));
    const view = mount();
    expect(await screen.findByRole('status')).toBeVisible();
    response.resolve(page([]));
    expect(
        await screen.findByText('Todos los calendarios activos están sincronizando')
    ).toBeVisible();
    view.unmount();
    mount();
    expect(await screen.findByRole('alert')).toBeVisible();
});

it('sends one retry and rereads the row after synchronization', async () => {
    const response = deferred<{ status: number; data: { status: string } }>();
    vi.mocked(fetchApi)
        .mockResolvedValueOnce(page())
        .mockReturnValueOnce(response.promise)
        .mockResolvedValueOnce(
            page([
                { ...row, status: CalendarSyncStatusEnum.OK, lastSyncAt: '2026-04-01T15:00:00Z' }
            ])
        );
    mount('?status=all');
    const button = await screen.findByRole('button', { name: 'Reintentar' });
    act(() => {
        button.click();
        button.click();
    });
    expect(button).toBeDisabled();
    await waitFor(() => expect(fetchApi).toHaveBeenCalledTimes(2));
    expect(fetchApi).toHaveBeenLastCalledWith(
        expect.objectContaining({
            method: 'POST',
            path: `/api/v1/admin/accommodation-calendars/${row.accommodationId}/sync`,
            body: { provider: 'booking' }
        })
    );
    response.resolve({ status: 200, data: { status: 'ok' } });
    expect(await screen.findByText('Calendario sincronizado')).toBeVisible();
    expect(screen.getByText(/12:00/)).toBeVisible();
});

it('keeps a terminal error and host link without a retry until remount', async () => {
    vi.mocked(fetchApi)
        .mockResolvedValue(page())
        .mockResolvedValueOnce(page())
        .mockResolvedValueOnce({ status: 200, data: { status: 'error', kind: 'terminal' } });
    const view = mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Reintentar' }));
    expect(
        await screen.findByText('El anfitrión tiene que volver a conectar su calendario')
    ).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Reintentar' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ver ficha del anfitrión' })).toHaveAttribute(
        'href',
        `/clientes/usuarios/${row.ownerId}`
    );
    expect(screen.queryByText('Calendario sincronizado')).not.toBeInTheDocument();
    view.unmount();
    mount();
    expect(await screen.findByRole('button', { name: 'Reintentar' })).toBeEnabled();
});

it.each([
    [{ status: 'error', kind: 'transient' }, 'El proveedor no está disponible temporalmente'],
    [{ status: 'skipped' }, 'No había nada para sincronizar']
] as const)('never reports a 200 $status as success', async (result, copy) => {
    vi.mocked(fetchApi)
        .mockResolvedValue(page())
        .mockResolvedValueOnce(page())
        .mockResolvedValueOnce({ status: 200, data: result });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByText(copy)).toBeVisible();
    expect(screen.queryByText('Calendario sincronizado')).not.toBeInTheDocument();
});

it.each([
    ['The feed responded with HTTP 500', 'httpStatus'],
    ['Google Calendar events.list failed with status 401', 'reconnect'],
    // Also a usage limit or a feed that blocks robots: reconnecting would not fix it.
    ['Google Calendar events.list failed with status 403', 'httpStatus'],
    [
        'Google Calendar connection has no refresh token — the host must reconnect the calendar',
        'reconnect'
    ],
    ['The feed does not look like a valid iCalendar (.ics) document', 'notCalendar'],
    ['Request timed out after 8000 ms', 'unreachable'],
    ['Response body exceeds maximum allowed size of 3000000 bytes', 'tooLarge'],
    ['HOS-663 REVOCATION_FAILED: upstream', 'revocation'],
    ['something never seen', 'other']
])('names the cause of %s', (message, reason) => {
    expect(calendarReason({ message }).key).toBe(
        `admin-pages.calendarConnections.reasons.${reason}`
    );
});
