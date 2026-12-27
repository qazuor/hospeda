/**
 * Restoring from the posts and events lists (HOS-3816, AC-F7b-9.1 to AC-F7b-9.3), with a
 * server whose state the test controls: what the list shows is what it answers.
 */
import { PermissionEnum } from '@repo/schemas';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestQueryClient } from '../../helpers/create-test-query-client';

const { addToast, fetchApi, permissions } = vi.hoisted(() => ({
    addToast: vi.fn(),
    fetchApi: vi.fn(),
    permissions: { value: [] as string[] }
}));

// The global setup mocks this hook to echo keys; the texts are asserted in Spanish.
vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/client', () => ({ fetchApi }));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ addToast }) }));
vi.mock('@/hooks/use-user-permissions', () => ({
    useUserPermissions: () => permissions.value,
    useHasPermission: (permission: string) => permissions.value.includes(permission)
}));
vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children }: { readonly children: React.ReactNode }) => children
}));
vi.mock('@tanstack/react-router', () => ({
    useNavigate: () => vi.fn(),
    Link: ({ children }: { readonly children: React.ReactNode }) => <span>{children}</span>,
    createFileRoute:
        () => (options: { validateSearch: (search: Record<string, unknown>) => unknown }) => ({
            options,
            useSearch: () => options.validateSearch({ includeDeleted: 'true' })
        })
}));
// The global setup mocks @repo/icons without the category exports the badges need.
vi.mock('@/features/posts/components/PostCategoryBadge', () => ({
    PostCategoryBadge: () => <span>Post</span>
}));
vi.mock('@/features/events/components/EventCategoryBadge', () => ({
    EventCategoryBadge: () => <span>Event</span>
}));

const { PostsPageComponent: PostsPage } = await import('@/features/posts/config/posts.config');
const { EventsPageComponent: EventsPage } = await import('@/features/events/config/events.config');

const DELETED_ID = '11111111-1111-4111-8111-111111111111';
const LIVE_ID = '22222222-2222-4222-8222-222222222222';
const NOW = '2026-12-01T10:00:00.000Z';
const AUTHOR_ID = '33333333-3333-4333-8333-333333333333';
const PAGINATION = {
    page: 1,
    pageSize: 25,
    total: 2,
    totalPages: 1,
    hasNextPage: false,
    hasPreviousPage: false
};

const post = (id: string, title: string, deleted: string | null) => ({
    id,
    slug: `restore-post-${id.slice(0, 8)}`,
    title,
    summary: 'Post summary used by the restore tests.',
    category: 'TOURISM',
    lifecycleState: 'ACTIVE',
    isFeatured: false,
    publishedAt: NOW,
    readingTimeMinutes: 5,
    media: null,
    authorId: AUTHOR_ID,
    author: null,
    relatedAccommodation: null,
    relatedDestination: null,
    relatedEvent: null,
    sponsorship: null,
    visibility: 'PUBLIC',
    moderationState: 'APPROVED',
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: deleted
});

const event = (id: string, name: string, deleted: string | null) => ({
    id,
    slug: `restore-event-${id.slice(0, 8)}`,
    name,
    summary: 'Event summary used by the restore tests.',
    description:
        'Event description used by the restore tests, long enough to satisfy the schema minimum length.',
    category: 'FESTIVAL',
    date: { start: NOW, precision: 'EXACT' },
    pricing: null,
    isFeatured: false,
    media: null,
    tags: [],
    authorId: AUTHOR_ID,
    author: null,
    organizer: null,
    location: null,
    organizerId: null,
    locationId: null,
    visibility: 'PUBLIC',
    moderationState: 'APPROVED',
    lifecycleState: 'ACTIVE',
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: deleted
});

/** What the server holds for the row that starts deleted. */
let deletedAt: string | null;
let onRestore: () => void;

const row = async (name: string) => {
    const table = within(await screen.findByRole('table'));
    const line = (await table.findByText(name)).closest('tr');
    if (!line) throw new Error(`No row for ${name}`);
    return within(line);
};

const restore = async (name: string) => {
    fireEvent.click((await row(name)).getByRole('button', { name: /^Restaurar/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Sí, restaurar' }));
};

const restoreCalls = () =>
    fetchApi.mock.calls
        .filter(([input]) => input.path.endsWith('/restore'))
        .map(([input]) => input);

/**
 * Renders one list page with a server that answers the given rows and flips the deleted
 * row to live on restore.
 */
const renderList = (page: React.ReactNode, items: () => readonly Record<string, unknown>[]) => {
    fetchApi.mockImplementation(async ({ path }: { path: string }) => {
        if (path.endsWith('/restore')) {
            onRestore();
            return { data: { success: true, data: {} }, status: 200 };
        }
        return {
            data: { success: true, data: { items: items(), pagination: PAGINATION } },
            status: 200
        };
    });
    render(<QueryClientProvider client={createTestQueryClient()}>{page}</QueryClientProvider>);
};

describe('restoring in the posts list', () => {
    const items = () => [
        post(DELETED_ID, 'Publicación Borrada', deletedAt),
        post(LIVE_ID, 'Publicación Viva', null)
    ];

    beforeEach(() => {
        vi.clearAllMocks();
        deletedAt = NOW;
        onRestore = () => {
            deletedAt = null;
        };
        permissions.value = [PermissionEnum.POST_RESTORE];
    });

    it('offers the deleted row Restore, not Delete, and the live row neither', async () => {
        renderList(<PostsPage />, items);
        const deleted = await row('Publicación Borrada');
        expect(deleted.getByText('Borrado')).toBeInTheDocument();
        expect(
            deleted.getByRole('button', { name: 'Restaurar Publicación Borrada' })
        ).toBeInTheDocument();
        expect(deleted.queryByRole('button', { name: /^Eliminar/ })).toBeNull();

        const live = await row('Publicación Viva');
        expect(live.queryByRole('button', { name: /^Restaurar/ })).toBeNull();
        expect(live.queryByRole('button', { name: /^Eliminar/ })).toBeNull();
        expect(live.getByText('Activo')).toBeInTheDocument();
    });

    it('with POST_DELETE but without POST_RESTORE a deleted row offers no Restore', async () => {
        permissions.value = [PermissionEnum.POST_DELETE];
        renderList(<PostsPage />, items);
        const deleted = await row('Publicación Borrada');
        expect(deleted.getByText('Borrado')).toBeInTheDocument();
        expect(deleted.queryByRole('button', { name: /^Restaurar/ })).toBeNull();
    });

    it('without POST_RESTORE a deleted row offers no Restore', async () => {
        permissions.value = [];
        renderList(<PostsPage />, items);
        const deleted = await row('Publicación Borrada');
        expect(deleted.queryByRole('button', { name: /^Restaurar/ })).toBeNull();
    });

    it('restores the row and the list updates by itself', async () => {
        renderList(<PostsPage />, items);
        await restore('Publicación Borrada');
        await waitFor(async () =>
            expect(
                (await row('Publicación Borrada')).queryByRole('button', { name: /^Restaurar/ })
            ).toBeNull()
        );
        expect(restoreCalls()).toEqual([
            { path: `/api/v1/admin/posts/${DELETED_ID}/restore`, method: 'POST' }
        ]);
    });

    it('when somebody else had restored it, shows it active and no error', async () => {
        renderList(<PostsPage />, items);
        await row('Publicación Borrada');
        deletedAt = null;
        onRestore = () => undefined;
        await restore('Publicación Borrada');
        await waitFor(async () =>
            expect(
                (await row('Publicación Borrada')).queryByRole('button', { name: /^Restaurar/ })
            ).toBeNull()
        );
        expect(addToast.mock.calls).toEqual([
            [expect.objectContaining({ message: 'Está activa de nuevo', variant: 'success' })]
        ]);
    });

    it('on an API error shows the reason and the row is still deleted', async () => {
        renderList(<PostsPage />, items);
        await row('Publicación Borrada');
        onRestore = () => {
            throw new Error('No se pudo restaurar: falta un permiso');
        };
        await restore('Publicación Borrada');
        await waitFor(() =>
            expect(addToast.mock.calls).toEqual([
                [
                    expect.objectContaining({
                        message: 'No se pudo restaurar: falta un permiso',
                        variant: 'error'
                    })
                ]
            ])
        );
        const deleted = await row('Publicación Borrada');
        expect(deleted.getByRole('button', { name: /^Restaurar/ })).toBeInTheDocument();
    });
});

describe('restoring in the events list', () => {
    const items = () => [
        event(DELETED_ID, 'Evento Borrado', deletedAt),
        event(LIVE_ID, 'Evento Vivo', null)
    ];

    beforeEach(() => {
        vi.clearAllMocks();
        deletedAt = NOW;
        onRestore = () => {
            deletedAt = null;
        };
        permissions.value = [PermissionEnum.EVENT_RESTORE];
    });

    it('offers the deleted row Restore, not Delete, and the live row neither', async () => {
        renderList(<EventsPage />, items);
        const deleted = await row('Evento Borrado');
        expect(deleted.getByText('Borrado')).toBeInTheDocument();
        expect(
            deleted.getByRole('button', { name: 'Restaurar Evento Borrado' })
        ).toBeInTheDocument();
        expect(deleted.queryByRole('button', { name: /^Eliminar/ })).toBeNull();

        const live = await row('Evento Vivo');
        expect(live.queryByRole('button', { name: /^Restaurar/ })).toBeNull();
        expect(live.queryByRole('button', { name: /^Eliminar/ })).toBeNull();
        expect(live.getByText('Activo')).toBeInTheDocument();
    });

    it('with EVENT_DELETE but without EVENT_RESTORE a deleted row offers no Restore', async () => {
        permissions.value = [PermissionEnum.EVENT_DELETE];
        renderList(<EventsPage />, items);
        const deleted = await row('Evento Borrado');
        expect(deleted.getByText('Borrado')).toBeInTheDocument();
        expect(deleted.queryByRole('button', { name: /^Restaurar/ })).toBeNull();
    });

    it('without EVENT_RESTORE a deleted row offers no Restore', async () => {
        permissions.value = [];
        renderList(<EventsPage />, items);
        const deleted = await row('Evento Borrado');
        expect(deleted.queryByRole('button', { name: /^Restaurar/ })).toBeNull();
    });

    it('the confirmation says a restored event reappears on the web when it was published', async () => {
        renderList(<EventsPage />, items);
        fireEvent.click((await row('Evento Borrado')).getByRole('button', { name: /^Restaurar/ }));
        const dialog = screen.getByTestId('restore-confirm-dialog');
        expect(dialog.textContent).toContain('reaparece en la web');
    });

    it('restores the row and the list updates by itself', async () => {
        renderList(<EventsPage />, items);
        await restore('Evento Borrado');
        await waitFor(async () =>
            expect(
                (await row('Evento Borrado')).queryByRole('button', { name: /^Restaurar/ })
            ).toBeNull()
        );
        expect(restoreCalls()).toEqual([
            { path: `/api/v1/admin/events/${DELETED_ID}/restore`, method: 'POST' }
        ]);
    });

    it('when somebody else had restored it, shows it active and no error', async () => {
        renderList(<EventsPage />, items);
        await row('Evento Borrado');
        deletedAt = null;
        onRestore = () => undefined;
        await restore('Evento Borrado');
        await waitFor(async () =>
            expect(
                (await row('Evento Borrado')).queryByRole('button', { name: /^Restaurar/ })
            ).toBeNull()
        );
        expect(addToast.mock.calls).toEqual([
            [expect.objectContaining({ message: 'Está activo de nuevo', variant: 'success' })]
        ]);
    });

    it('on an API error shows the reason and the row is still deleted', async () => {
        renderList(<EventsPage />, items);
        await row('Evento Borrado');
        onRestore = () => {
            throw new Error('No se pudo restaurar: falta un permiso');
        };
        await restore('Evento Borrado');
        await waitFor(() =>
            expect(addToast.mock.calls).toEqual([
                [
                    expect.objectContaining({
                        message: 'No se pudo restaurar: falta un permiso',
                        variant: 'error'
                    })
                ]
            ])
        );
        const deleted = await row('Evento Borrado');
        expect(deleted.getByRole('button', { name: /^Restaurar/ })).toBeInTheDocument();
    });
});
