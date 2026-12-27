/**
 * Restoring from the amenities and features lists (HOS-3812, AC-F7b-9.1 to AC-F7b-9.3),
 * with a server whose state the test controls: what the list shows is what it answers.
 * The trampa: the API has no AMENITY_RESTORE/FEATURE_RESTORE — restore asks for the
 * very same permission Delete uses, so the button does too.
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
// The global setup mocks @repo/icons without the *get* exports the type badge needs.
vi.mock('@/features/amenities/components/AmenityTypeBadge', () => ({
    AmenityTypeBadge: () => <span>Type</span>
}));

const { AmenitiesPageComponent: AmenitiesPage } = await import(
    '@/features/amenities/config/amenities.config'
);
const { FeaturesPageComponent: FeaturesPage } = await import(
    '@/features/features/config/features.config'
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
const DESCRIPTION = {
    es: 'Texto de prueba para restaurar.',
    en: 'Test text for restore.',
    pt: 'Texto de teste para restaurar.'
};

const amenity = (id: string, slug: string, deleted: string | null) => ({
    id,
    slug,
    description: DESCRIPTION,
    applicableVerticals: ['accommodation'],
    type: 'CLIMATE_CONTROL',
    icon: 'Wifi',
    isBuiltin: false,
    isFeatured: false,
    displayWeight: 10,
    lifecycleState: 'ACTIVE',
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: deleted
});

const feature = (id: string, slug: string, deleted: string | null) => ({
    id,
    slug,
    description: DESCRIPTION,
    applicableVerticals: ['accommodation'],
    category: 'LOCATION',
    icon: 'River',
    isBuiltin: false,
    isFeatured: false,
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

describe('restoring in the amenities list', () => {
    const items = () => [
        amenity(DELETED_ID, 'deleted-amenity', deletedAt),
        amenity(LIVE_ID, 'live-amenity', null)
    ];

    beforeEach(() => {
        vi.clearAllMocks();
        deletedAt = NOW;
        onRestore = () => {
            deletedAt = null;
        };
        permissions.value = [PermissionEnum.AMENITY_DELETE];
    });

    it('without AMENITY_DELETE a deleted row offers no Restore', async () => {
        // Amenities have no AMENITY_RESTORE: the same AMENITY_DELETE permission gates
        // both buttons, so the with/without permission pair collapses into one case.
        permissions.value = [];
        renderList(<AmenitiesPage />, items);
        const deleted = await row('Deleted Amenity');
        expect(deleted.getByText('Borrado')).toBeInTheDocument();
        expect(deleted.queryByRole('button', { name: /^Restaurar/ })).toBeNull();
    });

    it('marks the deleted row and offers it Restore instead of Delete', async () => {
        renderList(<AmenitiesPage />, items);
        const deleted = await row('Deleted Amenity');
        expect(deleted.getByText('Borrado')).toBeInTheDocument();
        expect(
            deleted.getByRole('button', { name: 'Restaurar Deleted Amenity' })
        ).toBeInTheDocument();
        expect(deleted.queryByRole('button', { name: /^Eliminar/ })).toBeNull();

        const live = await row('Live Amenity');
        expect(live.queryByText('Borrado')).toBeNull();
        expect(live.queryByRole('button', { name: /^Restaurar/ })).toBeNull();
        expect(live.getByRole('button', { name: /^Eliminar/ })).toBeInTheDocument();
        expect(live.getByText('Activo')).toBeInTheDocument();
    });

    it('restores the row and the list updates by itself', async () => {
        renderList(<AmenitiesPage />, items);
        await restore('Deleted Amenity');
        await waitFor(async () =>
            expect(
                (await row('Deleted Amenity')).queryByRole('button', { name: /^Restaurar/ })
            ).toBeNull()
        );
        expect((await row('Deleted Amenity')).getByText('Activo')).toBeInTheDocument();
        expect(restoreCalls()).toEqual([
            { path: `/api/v1/admin/amenities/${DELETED_ID}/restore`, method: 'POST' }
        ]);
    });

    it('when somebody else had restored it, shows it active and no error', async () => {
        renderList(<AmenitiesPage />, items);
        await row('Deleted Amenity');
        deletedAt = null;
        onRestore = () => undefined;
        await restore('Deleted Amenity');
        await waitFor(async () =>
            expect((await row('Deleted Amenity')).getByText('Activo')).toBeInTheDocument()
        );
        expect(addToast.mock.calls).toEqual([
            [expect.objectContaining({ message: 'Está activa de nuevo', variant: 'success' })]
        ]);
    });

    it('on an API error shows the reason and the row is still deleted', async () => {
        renderList(<AmenitiesPage />, items);
        await row('Deleted Amenity');
        onRestore = () => {
            throw new Error('No se pudo restaurar: falta un permiso');
        };
        await restore('Deleted Amenity');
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
        const deleted = await row('Deleted Amenity');
        expect(deleted.getByText('Borrado')).toBeInTheDocument();
        expect(deleted.getByRole('button', { name: /^Restaurar/ })).toBeInTheDocument();
    });
});

describe('restoring in the features list', () => {
    const items = () => [
        feature(DELETED_ID, 'deleted-feature', deletedAt),
        feature(LIVE_ID, 'live-feature', null)
    ];

    beforeEach(() => {
        vi.clearAllMocks();
        deletedAt = NOW;
        onRestore = () => {
            deletedAt = null;
        };
        permissions.value = [PermissionEnum.FEATURE_DELETE];
    });

    it('without FEATURE_DELETE a deleted row offers no Restore', async () => {
        // Features have no FEATURE_RESTORE: the same FEATURE_DELETE permission gates
        // both buttons, so the with/without permission pair collapses into one case.
        permissions.value = [];
        renderList(<FeaturesPage />, items);
        const deleted = await row('Deleted Feature');
        expect(deleted.getByText('Borrado')).toBeInTheDocument();
        expect(deleted.queryByRole('button', { name: /^Restaurar/ })).toBeNull();
    });

    it('marks the deleted row and offers it Restore instead of Delete', async () => {
        renderList(<FeaturesPage />, items);
        const deleted = await row('Deleted Feature');
        expect(deleted.getByText('Borrado')).toBeInTheDocument();
        expect(
            deleted.getByRole('button', { name: 'Restaurar Deleted Feature' })
        ).toBeInTheDocument();
        expect(deleted.queryByRole('button', { name: /^Eliminar/ })).toBeNull();

        const live = await row('Live Feature');
        expect(live.queryByText('Borrado')).toBeNull();
        expect(live.queryByRole('button', { name: /^Restaurar/ })).toBeNull();
        expect(live.getByRole('button', { name: /^Eliminar/ })).toBeInTheDocument();
        expect(live.getByText('Activo')).toBeInTheDocument();
    });

    it('restores the row and the list updates by itself', async () => {
        renderList(<FeaturesPage />, items);
        await restore('Deleted Feature');
        await waitFor(async () =>
            expect(
                (await row('Deleted Feature')).queryByRole('button', { name: /^Restaurar/ })
            ).toBeNull()
        );
        expect((await row('Deleted Feature')).getByText('Activo')).toBeInTheDocument();
        expect(restoreCalls()).toEqual([
            { path: `/api/v1/admin/features/${DELETED_ID}/restore`, method: 'POST' }
        ]);
    });

    it('when somebody else had restored it, shows it active and no error', async () => {
        renderList(<FeaturesPage />, items);
        await row('Deleted Feature');
        deletedAt = null;
        onRestore = () => undefined;
        await restore('Deleted Feature');
        await waitFor(async () =>
            expect((await row('Deleted Feature')).getByText('Activo')).toBeInTheDocument()
        );
        expect(addToast.mock.calls).toEqual([
            [expect.objectContaining({ message: 'Está activa de nuevo', variant: 'success' })]
        ]);
    });

    it('on an API error shows the reason and the row is still deleted', async () => {
        renderList(<FeaturesPage />, items);
        await row('Deleted Feature');
        onRestore = () => {
            throw new Error('No se pudo restaurar: falta un permiso');
        };
        await restore('Deleted Feature');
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
        const deleted = await row('Deleted Feature');
        expect(deleted.getByText('Borrado')).toBeInTheDocument();
        expect(deleted.getByRole('button', { name: /^Restaurar/ })).toBeInTheDocument();
    });
});
