/**
 * Restoring from the attractions and points-of-interest lists (HOS-3813, AC-F7b-9.1 to
 * AC-F7b-9.3), with a server whose state the test controls: what the list shows is what
 * it answers.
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

const { AttractionsPageComponent: AttractionsPage } = await import(
    '@/features/attractions/config/attractions.config'
);
const { PointsOfInterestPageComponent: PointsOfInterestPage } = await import(
    '@/features/points-of-interest/config/points-of-interest.config'
);

const DELETED_ID = '11111111-1111-4111-8111-111111111111';
const LIVE_ID = '22222222-2222-4222-8222-222222222222';
const DESTINATION_ID = '33333333-3333-4333-8333-333333333333';
const NOW = '2026-12-01T10:00:00.000Z';
const PAGINATION = {
    page: 1,
    pageSize: 25,
    total: 2,
    totalPages: 1,
    hasNextPage: false,
    hasPreviousPage: false
};

const attraction = (id: string, name: string, deleted: string | null) => ({
    id,
    slug: `restore-attraction-${id.slice(0, 8)}`,
    name,
    description: 'Attraction description used by the restore tests.',
    icon: 'River',
    destinationId: DESTINATION_ID,
    isFeatured: false,
    isBuiltin: false,
    displayWeight: 10,
    lifecycleState: 'ACTIVE',
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: deleted
});

const pointOfInterest = (id: string, esName: string, deleted: string | null) => ({
    id,
    slug: `restore-poi-${id.slice(0, 8)}`,
    nameI18n: { es: esName, en: null, pt: null },
    lat: -31.73,
    long: -60.53,
    type: 'PARK',
    descriptionI18n: { es: 'Texto del punto de interés.', en: null, pt: null },
    icon: 'TreePine',
    isFeatured: false,
    isBuiltin: false,
    displayWeight: 10,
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

describe('restoring in the attractions list', () => {
    const items = () => [
        attraction(DELETED_ID, 'Atractivo Borrado', deletedAt),
        attraction(LIVE_ID, 'Atractivo Vivo', null)
    ];

    beforeEach(() => {
        vi.clearAllMocks();
        deletedAt = NOW;
        onRestore = () => {
            deletedAt = null;
        };
        permissions.value = [PermissionEnum.ATTRACTION_RESTORE, PermissionEnum.ATTRACTION_DELETE];
    });

    it('marks the deleted row and offers it Restore instead of Delete', async () => {
        renderList(<AttractionsPage />, items);
        const deleted = await row('Atractivo Borrado');
        expect(deleted.getByText('Atractivo Borrado')).toBeInTheDocument();
        expect(
            deleted.getByRole('button', { name: 'Restaurar Atractivo Borrado' })
        ).toBeInTheDocument();
        expect(deleted.queryByRole('button', { name: /^Eliminar/ })).toBeNull();

        const live = await row('Atractivo Vivo');
        expect(live.queryByText('Atractivo Borrado')).toBeNull();
        expect(live.queryByRole('button', { name: /^Restaurar/ })).toBeNull();
        expect(live.getByRole('button', { name: /^Eliminar/ })).toBeInTheDocument();
        expect(live.getByText('Activo')).toBeInTheDocument();
    });

    it('without ATTRACTION_RESTORE a deleted row offers no Restore, even with DELETE', async () => {
        permissions.value = [PermissionEnum.ATTRACTION_DELETE];
        renderList(<AttractionsPage />, items);
        const deleted = await row('Atractivo Borrado');
        expect(deleted.getByText('Borrado')).toBeInTheDocument();
        expect(deleted.queryByRole('button', { name: /^Restaurar/ })).toBeNull();
    });

    it('with ATTRACTION_RESTORE alone the deleted row still offers Restore', async () => {
        permissions.value = [PermissionEnum.ATTRACTION_RESTORE];
        renderList(<AttractionsPage />, items);
        const deleted = await row('Atractivo Borrado');
        expect(deleted.getByRole('button', { name: /^Restaurar/ })).toBeInTheDocument();
        expect(deleted.queryByRole('button', { name: /^Eliminar/ })).toBeNull();
    });

    it('restores the row and the list updates by itself', async () => {
        renderList(<AttractionsPage />, items);
        await restore('Atractivo Borrado');
        await waitFor(async () =>
            expect((await row('Atractivo Borrado')).getByText('Activo')).toBeInTheDocument()
        );
        expect(
            (await row('Atractivo Borrado')).getByRole('button', { name: /^Eliminar/ })
        ).toBeInTheDocument();
        expect(restoreCalls()).toEqual([
            { path: `/api/v1/admin/attractions/${DELETED_ID}/restore`, method: 'POST' }
        ]);
    });

    it('when somebody else had restored it, shows it active and no error', async () => {
        renderList(<AttractionsPage />, items);
        await row('Atractivo Borrado');
        deletedAt = null;
        onRestore = () => undefined;
        await restore('Atractivo Borrado');
        await waitFor(async () =>
            expect((await row('Atractivo Borrado')).getByText('Activo')).toBeInTheDocument()
        );
        expect(addToast.mock.calls).toEqual([
            [expect.objectContaining({ message: 'Está activa de nuevo', variant: 'success' })]
        ]);
    });

    it('on an API error shows the reason and the row is still deleted', async () => {
        renderList(<AttractionsPage />, items);
        await row('Atractivo Borrado');
        onRestore = () => {
            throw new Error('No se pudo restaurar: falta un permiso');
        };
        await restore('Atractivo Borrado');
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
        const deleted = await row('Atractivo Borrado');
        expect(deleted.getByText('Atractivo Borrado')).toBeInTheDocument();
        expect(deleted.getByRole('button', { name: /^Restaurar/ })).toBeInTheDocument();
    });
});

describe('restoring in the points-of-interest list', () => {
    const items = () => [
        pointOfInterest(DELETED_ID, 'Mirador Borrado', deletedAt),
        pointOfInterest(LIVE_ID, 'Mirador Vivo', null)
    ];

    beforeEach(() => {
        vi.clearAllMocks();
        deletedAt = NOW;
        onRestore = () => {
            deletedAt = null;
        };
        permissions.value = [
            PermissionEnum.POINT_OF_INTEREST_RESTORE,
            PermissionEnum.POINT_OF_INTEREST_DELETE
        ];
    });

    it('marks the deleted row and offers it Restore instead of Delete', async () => {
        renderList(<PointsOfInterestPage />, items);
        const deleted = await row('Mirador Borrado');
        expect(deleted.getByText('Borrado')).toBeInTheDocument();
        expect(
            deleted.getByRole('button', { name: 'Restaurar Mirador Borrado' })
        ).toBeInTheDocument();
        expect(deleted.queryByRole('button', { name: /^Eliminar/ })).toBeNull();

        const live = await row('Mirador Vivo');
        expect(live.queryByText('Borrado')).toBeNull();
        expect(live.queryByRole('button', { name: /^Restaurar/ })).toBeNull();
        expect(live.getByRole('button', { name: /^Eliminar/ })).toBeInTheDocument();
        expect(live.getByText('Activo')).toBeInTheDocument();
    });

    it('without POINT_OF_INTEREST_RESTORE a deleted row offers no Restore, even with DELETE', async () => {
        permissions.value = [PermissionEnum.POINT_OF_INTEREST_DELETE];
        renderList(<PointsOfInterestPage />, items);
        const deleted = await row('Mirador Borrado');
        expect(deleted.getByText('Borrado')).toBeInTheDocument();
        expect(deleted.queryByRole('button', { name: /^Restaurar/ })).toBeNull();
    });

    it('with POINT_OF_INTEREST_RESTORE alone the deleted row still offers Restore', async () => {
        permissions.value = [PermissionEnum.POINT_OF_INTEREST_RESTORE];
        renderList(<PointsOfInterestPage />, items);
        const deleted = await row('Mirador Borrado');
        expect(deleted.getByRole('button', { name: /^Restaurar/ })).toBeInTheDocument();
        expect(deleted.queryByRole('button', { name: /^Eliminar/ })).toBeNull();
    });

    it('restores the row and the list updates by itself', async () => {
        renderList(<PointsOfInterestPage />, items);
        await restore('Mirador Borrado');
        await waitFor(async () =>
            expect((await row('Mirador Borrado')).getByText('Activo')).toBeInTheDocument()
        );
        expect((await row('Mirador Borrado')).queryByText('Borrado')).toBeNull();
        expect(restoreCalls()).toEqual([
            { path: `/api/v1/admin/points-of-interest/${DELETED_ID}/restore`, method: 'POST' }
        ]);
    });

    it('when somebody else had restored it, shows it active and no error', async () => {
        renderList(<PointsOfInterestPage />, items);
        await row('Mirador Borrado');
        deletedAt = null;
        onRestore = () => undefined;
        await restore('Mirador Borrado');
        await waitFor(async () =>
            expect((await row('Mirador Borrado')).getByText('Activo')).toBeInTheDocument()
        );
        expect(addToast.mock.calls).toEqual([
            [expect.objectContaining({ message: 'Está activo de nuevo', variant: 'success' })]
        ]);
    });

    it('on an API error shows the reason and the row is still deleted', async () => {
        renderList(<PointsOfInterestPage />, items);
        await row('Mirador Borrado');
        onRestore = () => {
            throw new Error('No se pudo restaurar: falta un permiso');
        };
        await restore('Mirador Borrado');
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
        const deleted = await row('Mirador Borrado');
        expect(deleted.getByText('Borrado')).toBeInTheDocument();
        expect(deleted.getByRole('button', { name: /^Restaurar/ })).toBeInTheDocument();
    });
});
