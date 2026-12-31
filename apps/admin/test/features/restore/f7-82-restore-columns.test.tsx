/**
 * Restoring from the destinations and users lists (HOS-3811, AC-F7b-9.1 to AC-F7b-9.3),
 * with a server whose state the test controls: what the list shows is what it answers.
 * The users list also covers the closed-on-request account: anonymized, so Restore must
 * NOT be offered.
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
vi.mock('@/lib/api/client', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/lib/api/client')>()),
    fetchApi
}));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ addToast }) }));
vi.mock('@/hooks/use-user-permissions', () => ({
    useUserPermissions: () => permissions.value,
    useHasPermission: (permission: string) => permissions.value.includes(permission)
}));
vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children }: { readonly children: React.ReactNode }) => children
}));
// The global setup mocks @repo/icons without the *get* exports these badges need.
vi.mock('@/features/users/components/AuthProviderBadge', () => ({
    AuthProviderBadge: () => <span>BETTER_AUTH</span>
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

const { DestinationsPageComponent: DestinationsPage } = await import(
    '@/features/destinations/config/destinations.config'
);
const { UsersPageComponent: UsersPage } = await import('@/features/users/config/users.config');

const DELETED_ID = '11111111-1111-4111-8111-111111111111';
const LIVE_ID = '22222222-2222-4222-8222-222222222222';
const CLOSED_ID = '44444444-4444-4444-8444-444444444444';
const NOW = '2026-12-01T10:00:00.000Z';
const PAGINATION = {
    page: 1,
    pageSize: 25,
    total: 3,
    totalPages: 1,
    hasNextPage: false,
    hasPreviousPage: false
};

const destination = (id: string, name: string, deleted: string | null) => ({
    id,
    slug: `restore-destination-${id.slice(0, 8)}`,
    name,
    summary: 'Destination summary used by the restore tests.',
    isFeatured: false,
    location: { city: 'Paraná', country: 'AR' },
    media: null,
    accommodationsCount: 0,
    destinationType: 'CITY',
    level: 4,
    path: `/restore-destination-${id.slice(0, 8)}`,
    reviewsCount: 0,
    averageRating: 0,
    lifecycleState: 'ACTIVE',
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: deleted
});

const user = (id: string, displayName: string, email: string, deleted: string | null) => ({
    id,
    slug: `restore-user-${id.slice(0, 8)}`,
    email,
    displayName,
    firstName: null,
    lastName: null,
    authProvider: 'BETTER_AUTH',
    lifecycleState: 'ACTIVE',
    visibility: 'PUBLIC',
    contactInfo: null,
    location: { city: 'Paraná', country: 'AR' },
    profile: null,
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

describe('restoring in the destinations list', () => {
    const items = () => [
        destination(DELETED_ID, 'Destino Borrado', deletedAt),
        destination(LIVE_ID, 'Destino Vivo', null)
    ];

    beforeEach(() => {
        vi.clearAllMocks();
        deletedAt = NOW;
        onRestore = () => {
            deletedAt = null;
        };
        permissions.value = [PermissionEnum.DESTINATION_RESTORE];
    });

    it('offers the deleted row Restore, not Delete, and the live row neither', async () => {
        renderList(<DestinationsPage />, items);
        const deleted = await row('Destino Borrado');
        expect(deleted.getByText('Borrado')).toBeInTheDocument();
        expect(
            deleted.getByRole('button', { name: 'Restaurar Destino Borrado' })
        ).toBeInTheDocument();
        expect(deleted.queryByRole('button', { name: /^Eliminar/ })).toBeNull();

        const live = await row('Destino Vivo');
        expect(live.queryByRole('button', { name: /^Restaurar/ })).toBeNull();
        expect(live.queryByRole('button', { name: /^Eliminar/ })).toBeNull();
        expect(live.getByText('Activo')).toBeInTheDocument();
    });

    it('with DESTINATION_DELETE but without DESTINATION_RESTORE no Restore is offered', async () => {
        permissions.value = [PermissionEnum.DESTINATION_DELETE];
        renderList(<DestinationsPage />, items);
        const deleted = await row('Destino Borrado');
        expect(deleted.getByText('Borrado')).toBeInTheDocument();
        expect(deleted.queryByRole('button', { name: /^Restaurar/ })).toBeNull();
    });

    it('without DESTINATION_RESTORE a deleted row offers no Restore', async () => {
        permissions.value = [];
        renderList(<DestinationsPage />, items);
        const deleted = await row('Destino Borrado');
        expect(deleted.queryByRole('button', { name: /^Restaurar/ })).toBeNull();
    });

    it('restores the row and the list updates by itself', async () => {
        renderList(<DestinationsPage />, items);
        await restore('Destino Borrado');
        await waitFor(async () =>
            expect(
                (await row('Destino Borrado')).queryByRole('button', { name: /^Restaurar/ })
            ).toBeNull()
        );
        expect(restoreCalls()).toEqual([
            { path: `/api/v1/admin/destinations/${DELETED_ID}/restore`, method: 'POST' }
        ]);
    });

    it('when somebody else had restored it, shows it active and no error', async () => {
        renderList(<DestinationsPage />, items);
        await row('Destino Borrado');
        deletedAt = null;
        onRestore = () => undefined;
        await restore('Destino Borrado');
        await waitFor(async () =>
            expect(
                (await row('Destino Borrado')).queryByRole('button', { name: /^Restaurar/ })
            ).toBeNull()
        );
        expect(addToast.mock.calls).toEqual([
            [expect.objectContaining({ message: 'Está activo de nuevo', variant: 'success' })]
        ]);
    });

    it('on an API error shows the reason and the row is still deleted', async () => {
        renderList(<DestinationsPage />, items);
        await row('Destino Borrado');
        onRestore = () => {
            throw new Error('No se pudo restaurar: falta un permiso');
        };
        await restore('Destino Borrado');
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
        const deleted = await row('Destino Borrado');
        expect(deleted.getByRole('button', { name: /^Restaurar/ })).toBeInTheDocument();
    });
});

describe('restoring in the users list', () => {
    const items = () => [
        user(DELETED_ID, 'Usuario Borrado', 'borrado@example.com', deletedAt),
        user(LIVE_ID, 'Vivo', 'vivo@example.com', null),
        user(CLOSED_ID, 'deleted-user', `deleted-${CLOSED_ID}@pseudonym.invalid`, deletedAt)
    ];

    beforeEach(() => {
        vi.clearAllMocks();
        deletedAt = NOW;
        onRestore = () => {
            deletedAt = null;
        };
        permissions.value = [PermissionEnum.USER_RESTORE, PermissionEnum.USER_DELETE];
    });

    it('offers a deleted account Restore instead of Delete, and hides Delete while deleted', async () => {
        renderList(<UsersPage />, items);
        const deleted = await row('Usuario Borrado');
        expect(
            deleted.getByRole('button', { name: 'Restaurar Usuario Borrado' })
        ).toBeInTheDocument();
        expect(deleted.queryByRole('button', { name: /^Eliminar/ })).toBeNull();

        const live = await row('Vivo');
        expect(live.queryByRole('button', { name: /^Restaurar/ })).toBeNull();
        expect(live.getByRole('button', { name: /^Eliminar/ })).toBeInTheDocument();
    });

    it('does not offer Restore for a closed-on-request account (anonymized)', async () => {
        renderList(<UsersPage />, items);
        const closed = await row('deleted-user');
        expect(closed.queryByRole('button', { name: /^Restaurar/ })).toBeNull();
        expect(closed.queryByRole('button', { name: /^Eliminar/ })).toBeNull();
    });

    it('without USER_RESTORE a deleted row offers no Restore', async () => {
        permissions.value = [PermissionEnum.USER_DELETE];
        renderList(<UsersPage />, items);
        const deleted = await row('Usuario Borrado');
        expect(deleted.queryByRole('button', { name: /^Restaurar/ })).toBeNull();
    });

    it('with USER_RESTORE alone the deleted row still offers Restore', async () => {
        permissions.value = [PermissionEnum.USER_RESTORE];
        renderList(<UsersPage />, items);
        const deleted = await row('Usuario Borrado');
        expect(deleted.getByRole('button', { name: /^Restaurar/ })).toBeInTheDocument();
        expect(deleted.queryByRole('button', { name: /^Eliminar/ })).toBeNull();
    });

    it('restores the row and the list updates by itself', async () => {
        renderList(<UsersPage />, items);
        await restore('Usuario Borrado');
        await waitFor(async () =>
            expect(
                (await row('Usuario Borrado')).queryByRole('button', { name: /^Restaurar/ })
            ).toBeNull()
        );
        expect(
            (await row('Usuario Borrado')).getByRole('button', { name: /^Eliminar/ })
        ).toBeInTheDocument();
        expect(restoreCalls()).toEqual([
            { path: `/api/v1/admin/users/${DELETED_ID}/restore`, method: 'POST' }
        ]);
    });

    it('when somebody else had restored it, shows it active and no error', async () => {
        renderList(<UsersPage />, items);
        await row('Usuario Borrado');
        deletedAt = null;
        onRestore = () => undefined;
        await restore('Usuario Borrado');
        await waitFor(async () =>
            expect((await row('Usuario Borrado')).getByRole('button', { name: /^Eliminar/ }))
        );
        expect(addToast.mock.calls).toEqual([
            [expect.objectContaining({ message: 'Está activo de nuevo', variant: 'success' })]
        ]);
    });

    it('on an API error shows the reason and the row is still deleted', async () => {
        renderList(<UsersPage />, items);
        await row('Usuario Borrado');
        onRestore = () => {
            throw new Error('No se pudo restaurar: falta un permiso');
        };
        await restore('Usuario Borrado');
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
        const deleted = await row('Usuario Borrado');
        expect(deleted.getByRole('button', { name: /^Restaurar/ })).toBeInTheDocument();
    });
});
