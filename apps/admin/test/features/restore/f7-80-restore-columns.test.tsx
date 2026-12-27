/**
 * Restoring from the event organizers and sponsors lists (HOS-3810, AC-F7b-9.1 to AC-F7b-9.3),
 * with a server whose state the test controls: what the list shows is what it answers.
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
// The global setup mocks @repo/icons without the sponsor-type exports the badge needs.
vi.mock('@/features/sponsors/components/SponsorTypeBadge', () => ({
    SponsorTypeBadge: () => <span>Sponsor</span>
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

const { EventOrganizersPageComponent: OrganizersPage } = await import(
    '@/features/event-organizers/config/event-organizers.config'
);
const { SponsorsPageComponent: SponsorsPage } = await import(
    '@/features/sponsors/config/sponsors.config'
);

const DELETED_ID = '11111111-1111-4111-8111-111111111111';
const LIVE_ID = '22222222-2222-4222-8222-222222222222';
const NOW = '2026-12-01T10:00:00.000Z';
const PAGINATION = {
    page: 1,
    pageSize: 25,
    total: 2,
    totalPages: 1,
    hasNextPage: false,
    hasPreviousPage: false
};

const organizer = (id: string, name: string, deleted: string | null) => ({
    id,
    name,
    description: 'Organizer used by the restore tests.',
    lifecycleState: 'ACTIVE',
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: deleted
});

const sponsor = (id: string, name: string, deleted: string | null) => ({
    id,
    name,
    type: 'POST_SPONSOR',
    description: 'Sponsor used by the restore tests.',
    contactInfo: null,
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

describe('restoring in the event organizers list', () => {
    const items = () => [
        organizer(DELETED_ID, 'Borrado SA', deletedAt),
        organizer(LIVE_ID, 'Vivo SA', null)
    ];

    beforeEach(() => {
        vi.clearAllMocks();
        deletedAt = NOW;
        onRestore = () => {
            deletedAt = null;
        };
        permissions.value = [
            PermissionEnum.EVENT_ORGANIZER_RESTORE,
            PermissionEnum.EVENT_ORGANIZER_DELETE,
            PermissionEnum.EVENT_ORGANIZER_LIFECYCLE_CHANGE
        ];
    });

    it('marks the deleted row and offers it Restore, not Delete nor the inline state', async () => {
        renderList(<OrganizersPage />, items);
        const deleted = await row('Borrado SA');
        expect(deleted.getByText('Borrado')).toBeInTheDocument();
        expect(deleted.getByRole('button', { name: 'Restaurar Borrado SA' })).toBeInTheDocument();
        expect(deleted.queryByRole('button', { name: /^Eliminar/ })).toBeNull();
        expect(deleted.queryByText('Activo')).toBeNull();

        const live = await row('Vivo SA');
        expect(live.queryByText('Borrado')).toBeNull();
        expect(live.queryByRole('button', { name: /^Restaurar/ })).toBeNull();
        expect(live.getByRole('button', { name: 'Eliminar Vivo SA' })).toBeInTheDocument();
        expect(live.getByText('Activo')).toBeInTheDocument();
    });

    it('without EVENT_ORGANIZER_RESTORE a deleted row offers no Restore', async () => {
        permissions.value = [PermissionEnum.EVENT_ORGANIZER_DELETE];
        renderList(<OrganizersPage />, items);
        const deleted = await row('Borrado SA');
        expect(deleted.getByText('Borrado')).toBeInTheDocument();
        expect(deleted.queryByRole('button', { name: /^Restaurar/ })).toBeNull();
    });

    it('with EVENT_ORGANIZER_RESTORE alone the deleted row still offers Restore', async () => {
        permissions.value = [PermissionEnum.EVENT_ORGANIZER_RESTORE];
        renderList(<OrganizersPage />, items);
        const deleted = await row('Borrado SA');
        expect(deleted.getByRole('button', { name: /^Restaurar/ })).toBeInTheDocument();
        expect(deleted.queryByRole('button', { name: /^Eliminar/ })).toBeNull();
    });

    it('restores the row and the list updates by itself', async () => {
        renderList(<OrganizersPage />, items);
        await restore('Borrado SA');
        await waitFor(async () =>
            expect((await row('Borrado SA')).getByText('Activo')).toBeInTheDocument()
        );
        expect((await row('Borrado SA')).queryByText('Borrado')).toBeNull();
        expect(restoreCalls()).toEqual([
            { path: `/api/v1/admin/event-organizers/${DELETED_ID}/restore`, method: 'POST' }
        ]);
    });

    it('when somebody else had restored it, shows it active and no error', async () => {
        renderList(<OrganizersPage />, items);
        await row('Borrado SA');
        deletedAt = null;
        onRestore = () => undefined;
        await restore('Borrado SA');
        await waitFor(async () =>
            expect((await row('Borrado SA')).getByText('Activo')).toBeInTheDocument()
        );
        expect(addToast.mock.calls).toEqual([
            [expect.objectContaining({ message: 'Está activo de nuevo', variant: 'success' })]
        ]);
    });

    it('on an API error shows the reason and the row is still deleted', async () => {
        renderList(<OrganizersPage />, items);
        await row('Borrado SA');
        onRestore = () => {
            throw new Error('No se pudo restaurar: falta un permiso');
        };
        await restore('Borrado SA');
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
        const deleted = await row('Borrado SA');
        expect(deleted.getByText('Borrado')).toBeInTheDocument();
        expect(deleted.getByRole('button', { name: /^Restaurar/ })).toBeInTheDocument();
    });
});

describe('restoring in the sponsors list', () => {
    const items = () => [
        sponsor(DELETED_ID, 'Borrado SA', deletedAt),
        sponsor(LIVE_ID, 'Vivo SA', null)
    ];

    beforeEach(() => {
        vi.clearAllMocks();
        deletedAt = NOW;
        onRestore = () => {
            deletedAt = null;
        };
        permissions.value = [
            PermissionEnum.POST_SPONSOR_RESTORE,
            PermissionEnum.POST_SPONSOR_DELETE,
            PermissionEnum.POST_SPONSOR_LIFECYCLE_CHANGE
        ];
    });

    it('marks the deleted row and offers it Restore, not Delete nor the inline state', async () => {
        renderList(<SponsorsPage />, items);
        const deleted = await row('Borrado SA');
        expect(deleted.getByText('Borrado')).toBeInTheDocument();
        expect(deleted.getByRole('button', { name: 'Restaurar Borrado SA' })).toBeInTheDocument();
        expect(deleted.queryByRole('button', { name: /^Eliminar/ })).toBeNull();
        expect(deleted.queryByText('Activo')).toBeNull();

        const live = await row('Vivo SA');
        expect(live.queryByText('Borrado')).toBeNull();
        expect(live.queryByRole('button', { name: /^Restaurar/ })).toBeNull();
        expect(live.getByRole('button', { name: 'Eliminar Vivo SA' })).toBeInTheDocument();
        expect(live.getByText('Activo')).toBeInTheDocument();
    });

    it('without POST_SPONSOR_RESTORE a deleted row offers no Restore', async () => {
        permissions.value = [PermissionEnum.POST_SPONSOR_DELETE];
        renderList(<SponsorsPage />, items);
        const deleted = await row('Borrado SA');
        expect(deleted.getByText('Borrado')).toBeInTheDocument();
        expect(deleted.queryByRole('button', { name: /^Restaurar/ })).toBeNull();
    });

    it('with POST_SPONSOR_RESTORE alone the deleted row still offers Restore', async () => {
        permissions.value = [PermissionEnum.POST_SPONSOR_RESTORE];
        renderList(<SponsorsPage />, items);
        const deleted = await row('Borrado SA');
        expect(deleted.getByRole('button', { name: /^Restaurar/ })).toBeInTheDocument();
        expect(deleted.queryByRole('button', { name: /^Eliminar/ })).toBeNull();
    });

    it('restores the row and the list updates by itself', async () => {
        renderList(<SponsorsPage />, items);
        await restore('Borrado SA');
        await waitFor(async () =>
            expect((await row('Borrado SA')).getByText('Activo')).toBeInTheDocument()
        );
        expect((await row('Borrado SA')).queryByText('Borrado')).toBeNull();
        expect(restoreCalls()).toEqual([
            { path: `/api/v1/admin/post-sponsors/${DELETED_ID}/restore`, method: 'POST' }
        ]);
    });

    it('when somebody else had restored it, shows it active and no error', async () => {
        renderList(<SponsorsPage />, items);
        await row('Borrado SA');
        deletedAt = null;
        onRestore = () => undefined;
        await restore('Borrado SA');
        await waitFor(async () =>
            expect((await row('Borrado SA')).getByText('Activo')).toBeInTheDocument()
        );
        expect(addToast.mock.calls).toEqual([
            [expect.objectContaining({ message: 'Está activo de nuevo', variant: 'success' })]
        ]);
    });

    it('on an API error shows the reason and the row is still deleted', async () => {
        renderList(<SponsorsPage />, items);
        await row('Borrado SA');
        onRestore = () => {
            throw new Error('No se pudo restaurar: falta un permiso');
        };
        await restore('Borrado SA');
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
        const deleted = await row('Borrado SA');
        expect(deleted.getByText('Borrado')).toBeInTheDocument();
        expect(deleted.getByRole('button', { name: /^Restaurar/ })).toBeInTheDocument();
    });
});
