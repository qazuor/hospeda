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
import { ToastProvider } from '@/components/ui/ToastProvider';
import { fetchApi } from '@/lib/api/client';
import { Route } from '@/routes/_authed/plataforma/auditoria';

vi.unmock('@tanstack/react-router');
vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));
vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children }: { readonly children: React.ReactNode }) => children
}));
vi.mock('@/components/entity-form/fields/entity-selects/UserSelectField', () => ({
    UserSelectField: ({ onChange }: { readonly onChange: (id: string) => void }) => (
        <button
            type="button"
            onClick={() => onChange(actorId)}
        >
            Elegir Ana
        </button>
    )
}));

const actorId = 'be7aa24c-8e7b-4c08-93c9-748b552bd003';
const targetId = 'be7aa24c-8e7b-4c08-93c9-748b552bd004';
const row = {
    id: actorId,
    logType: 'audit',
    eventType: 'admin.mutation',
    severity: 'info',
    actorId,
    actorName: 'Ana',
    actorEmail: 'ana@example.test',
    entity: 'events',
    targetId,
    action: 'restore',
    changedFields: ['title'],
    confirmed: false,
    statusCode: null,
    loggedAt: new Date('2026-04-01T12:00:00Z'),
    message: 'Not rendered'
};

function mount(search = '') {
    const root = createRootRoute();
    const authed = createRoute({ getParentRoute: () => root, id: '_authed' });
    const list = Route.update({
        getParentRoute: () => authed,
        path: '/plataforma/auditoria',
        beforeLoad: () => {}
    } as Parameters<typeof Route.update>[0]);
    const links = ['/clientes/usuarios/$id', '/contenido/eventos/$id'].map((path) =>
        createRoute({ getParentRoute: () => authed, path })
    );
    const history = createMemoryHistory({ initialEntries: [`/plataforma/auditoria${search}`] });
    const router = createRouter({
        routeTree: root.addChildren([authed.addChildren([list, ...links])]),
        history
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return {
        history,
        ...render(
            <QueryClientProvider client={client}>
                <ToastProvider>
                    <RouterProvider router={router as never} />
                </ToastProvider>
            </QueryClientProvider>
        )
    };
}

function mockList(items: readonly unknown[], status = 'ok') {
    vi.mocked(fetchApi).mockImplementation(async ({ path }) => ({
        status: 200,
        data: path.endsWith('/facets')
            ? { entities: ['events'], actions: ['restore'] }
            : path.endsWith('/entity-refs/resolve')
              ? {
                    refs: [
                        {
                            type: 'event',
                            id: targetId,
                            status,
                            name: 'Fiesta de la Playa',
                            context: [{ kind: 'text', value: 'Colón' }]
                        }
                    ]
                }
              : {
                    items,
                    pagination: {
                        page: 1,
                        pageSize: 50,
                        total: items.length,
                        totalPages: 1,
                        hasNextPage: false,
                        hasPreviousPage: false
                    }
                }
    }));
}

beforeEach(() => {
    vi.mocked(fetchApi).mockReset();
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});

it.each([
    ['deleted', 'Fiesta de la Playa (borrado)'],
    ['missing', 'Evento que ya no existe'],
    ['forbidden', 'Evento (sin permiso para verlo)']
])('keeps the target state %s distinct', async (status, label) => {
    mockList([row], status);
    mount();
    expect(await screen.findByText(label)).toBeVisible();
    expect(screen.queryByRole('link', { name: label })).not.toBeInTheDocument();
    expect(screen.getByRole('table')).not.toHaveTextContent(targetId);
});

it('retries a failed target lookup instead of claiming deletion', async () => {
    mockList([row]);
    const list = vi.mocked(fetchApi).getMockImplementation();
    if (!list) throw new Error('Missing API mock');
    let fail = true;
    vi.mocked(fetchApi).mockImplementation(async (input) => {
        if (fail && input.path.endsWith('/entity-refs/resolve')) throw new Error('Offline');
        return list(input);
    });
    mount();
    expect(await screen.findByText('No pudimos cargar el nombre')).toBeVisible();
    expect(screen.queryByText(/borrado/i)).not.toBeInTheDocument();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByRole('link', { name: 'Fiesta de la Playa' })).toBeVisible();
});

it('persists combined filters, reloads them and provides a filter-specific empty state', async () => {
    mockList([]);
    const view = mount('?eventType=admin.mutation');
    await screen.findByRole('option', { name: 'Eventos' });
    fireEvent.change(screen.getByRole('combobox', { name: 'Entidad' }), {
        target: { value: 'events' }
    });
    await waitFor(() =>
        expect(new URLSearchParams(view.history.location.search).get('entity')).toBe('events')
    );
    fireEvent.change(screen.getByRole('combobox', { name: 'Acción' }), {
        target: { value: 'restore' }
    });
    await waitFor(() =>
        expect(new URLSearchParams(view.history.location.search).get('action')).toBe('restore')
    );
    fireEvent.click(screen.getByRole('button', { name: 'Elegir Ana' }));
    await waitFor(() =>
        expect(new URLSearchParams(view.history.location.search).get('actorId')).toBe(actorId)
    );
    fireEvent.change(screen.getByRole('searchbox', { name: 'ID afectado' }), {
        target: { value: targetId }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Buscar' }));
    await waitFor(() =>
        expect(new URLSearchParams(view.history.location.search).get('targetId')).toBe(targetId)
    );
    const search = view.history.location.search;
    view.unmount();
    vi.mocked(fetchApi).mockClear();
    const reloaded = mount(search);
    expect(await screen.findByText('Ningún cambio coincide con estos filtros')).toBeVisible();
    expect(fetchApi).toHaveBeenCalledWith(
        expect.objectContaining({
            path: expect.stringMatching(
                new RegExp(
                    `/audit-logs\\?.*eventType=admin\\.mutation.*actorId=${actorId}.*entity=events.*action=restore.*targetId=${targetId}`
                )
            )
        })
    );
    fireEvent.click(screen.getByRole('button', { name: 'Limpiar filtros' }));
    await waitFor(() => expect(reloaded.history.location.search).toBe(''));
});

it('names actors and changes, explains unconfirmed results and keeps unknown actions', async () => {
    mockList([
        row,
        {
            ...row,
            id: targetId,
            actorName: null,
            actorEmail: null,
            action: 'rebuild-index',
            confirmed: true,
            statusCode: 204
        }
    ]);
    mount();
    expect(await screen.findByRole('link', { name: 'Ana' })).toHaveAttribute(
        'href',
        `/clientes/usuarios/${actorId}`
    );
    expect(screen.getByText('ana@example.test')).toBeVisible();
    expect(screen.getByText(/cuenta borrada/i)).toBeVisible();
    expect(within(screen.getByRole('table')).getByText('Restauró')).toBeVisible();
    expect(screen.getByText('Rebuild index')).toBeVisible();
    // The person filter labels itself: only it and the column header say it.
    expect(screen.getAllByText('Quién')).toHaveLength(1);
    expect((await screen.findAllByRole('link', { name: 'Fiesta de la Playa' }))[0]).toHaveAttribute(
        'href',
        `/contenido/eventos/${targetId}`
    );
    expect(screen.getAllByText('Colón')).toHaveLength(2);
    expect(
        vi
            .mocked(fetchApi)
            .mock.calls.filter(([call]) => call.path.endsWith('/entity-refs/resolve'))
    ).toEqual([
        [
            expect.objectContaining({
                method: 'POST',
                body: { refs: [{ type: 'event', id: targetId }] }
            })
        ]
    ]);
    expect(screen.getAllByText('title')).toHaveLength(2);
    expect(screen.getByText('Sin confirmar')).toHaveAttribute(
        'title',
        'Se intentó, pero no sabemos si llegó a hacerse'
    );
    expect(screen.getByRole('table')).not.toHaveTextContent(targetId);
});
