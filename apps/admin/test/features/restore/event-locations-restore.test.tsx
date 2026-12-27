/**
 * Restoring from the real list of event locations (HOS-3818, AC-F7b-9.1 to AC-F7b-9.3), with a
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

const { EventLocationsPageComponent: Page } = await import(
    '@/features/event-locations/config/event-locations.config'
);

const DELETED_ID = '11111111-1111-4111-8111-111111111111';
const LIVE_ID = '22222222-2222-4222-8222-222222222222';
const NOW = '2026-12-01T10:00:00.000Z';

/** What the server holds for the row that starts deleted. */
let deletedAt: string | null;
let onRestore: () => void;

const location = (id: string, placeName: string, deleted: string | null) => ({
    id,
    placeName,
    destinationId: '33333333-3333-4333-8333-333333333333',
    lifecycleState: 'ACTIVE',
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: deleted
});

const row = async (name: string) => {
    const table = within(await screen.findByRole('table'));
    const line = (await table.findByText(name)).closest('tr');
    if (!line) throw new Error(`No row for ${name}`);
    return within(line);
};

const restore = async () => {
    fireEvent.click((await row('Borrado SA')).getByRole('button', { name: /^Restaurar/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Sí, restaurar' }));
};

const restoreCalls = () =>
    fetchApi.mock.calls
        .filter(([input]) => input.path.endsWith('/restore'))
        .map(([input]) => input);

describe('restoring in the event locations list', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        deletedAt = NOW;
        onRestore = () => {
            deletedAt = null;
        };
        permissions.value = [
            PermissionEnum.EVENT_LOCATION_RESTORE,
            PermissionEnum.EVENT_LOCATION_DELETE,
            PermissionEnum.EVENT_LOCATION_LIFECYCLE_CHANGE
        ];
        fetchApi.mockImplementation(async ({ path }: { path: string }) => {
            if (path.endsWith('/restore')) {
                onRestore();
                return { data: { success: true, data: {} }, status: 200 };
            }
            return {
                data: {
                    success: true,
                    data: {
                        items: [
                            location(DELETED_ID, 'Borrado SA', deletedAt),
                            location(LIVE_ID, 'Vivo SA', null)
                        ],
                        pagination: {
                            page: 1,
                            pageSize: 25,
                            total: 2,
                            totalPages: 1,
                            hasNextPage: false,
                            hasPreviousPage: false
                        }
                    }
                },
                status: 200
            };
        });
        render(
            <QueryClientProvider client={createTestQueryClient()}>
                <Page />
            </QueryClientProvider>
        );
    });

    it('marks the deleted row and offers it Restore, not Delete nor the inline state', async () => {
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

    it('restores the row and the list updates by itself', async () => {
        await restore();
        await waitFor(async () =>
            expect((await row('Borrado SA')).getByText('Activo')).toBeInTheDocument()
        );
        expect((await row('Borrado SA')).queryByText('Borrado')).toBeNull();
        expect(restoreCalls()).toEqual([
            { path: `/api/v1/admin/event-locations/${DELETED_ID}/restore`, method: 'POST' }
        ]);
    });

    it('when somebody else had restored it, shows it active and no error', async () => {
        await row('Borrado SA');
        deletedAt = null;
        onRestore = () => undefined;
        await restore();
        await waitFor(async () =>
            expect((await row('Borrado SA')).getByText('Activo')).toBeInTheDocument()
        );
        expect(addToast.mock.calls).toEqual([
            [expect.objectContaining({ message: 'Está activa de nuevo', variant: 'success' })]
        ]);
    });

    it('on an API error shows the reason and the row is still deleted', async () => {
        onRestore = () => {
            throw new Error('No se pudo restaurar: falta un permiso');
        };
        await restore();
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
