/**
 * Restoring from the host-trades and moderation-terms lists (HOS-3814, AC-F7b-9.1 to
 * AC-F7b-9.3), with a server whose state the test controls: what the list shows is what
 * it answers. The moderation-terms confirmation warns that a restored term filters
 * texts again immediately.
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

const { HostTradesPageComponent: HostTradesPage } = await import(
    '@/features/host-trades/config/host-trades.config'
);
const { ModerationTermsPageComponent: ModerationTermsPage } = await import(
    '@/features/content-moderation/config/moderation-terms.config'
);

const DELETED_ID = '11111111-1111-4111-8111-111111111111';
const LIVE_ID = '22222222-2222-4222-8222-222222222222';
const DESTINATION_ID = '33333333-3333-4333-8333-333333333333';
const AUTHOR_ID = '44444444-4444-4444-8444-444444444444';
const NOW = '2026-12-01T10:00:00.000Z';
const PAGINATION = {
    page: 1,
    pageSize: 25,
    total: 2,
    totalPages: 1,
    hasNextPage: false,
    hasPreviousPage: false
};

const hostTrade = (id: string, name: string, deleted: string | null) => ({
    id,
    name,
    slug: `restore-provider-${id.slice(0, 8)}`,
    contact: 'https://example.com',
    benefit: 'Descuento del 10%',
    destinationId: DESTINATION_ID,
    createdById: AUTHOR_ID,
    updatedById: AUTHOR_ID,
    isActive: true,
    lifecycleState: 'ACTIVE',
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: deleted
});

const moderationTerm = (id: string, term: string, deleted: string | null) => ({
    id,
    term,
    kind: 'word',
    category: 'spam',
    severity: 1,
    enabled: true,
    createdAt: NOW,
    updatedAt: NOW,
    createdById: null,
    updatedById: null,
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

describe('restoring in the host-trades list', () => {
    const items = () => [
        hostTrade(DELETED_ID, 'Proveedor Borrado', deletedAt),
        hostTrade(LIVE_ID, 'Proveedor Vivo', null)
    ];

    beforeEach(() => {
        vi.clearAllMocks();
        deletedAt = NOW;
        onRestore = () => {
            deletedAt = null;
        };
        permissions.value = [PermissionEnum.HOST_TRADE_RESTORE, PermissionEnum.HOST_TRADE_DELETE];
    });

    it('offers the deleted row Restore instead of Delete', async () => {
        renderList(<HostTradesPage />, items);
        const deleted = await row('Proveedor Borrado');
        expect(deleted.getByText('Borrado')).toBeInTheDocument();
        expect(
            deleted.getByRole('button', { name: 'Restaurar Proveedor Borrado' })
        ).toBeInTheDocument();
        expect(deleted.queryByRole('button', { name: /^Eliminar/ })).toBeNull();

        const live = await row('Proveedor Vivo');
        expect(live.queryByRole('button', { name: /^Restaurar/ })).toBeNull();
        expect(live.getByRole('button', { name: /^Eliminar/ })).toBeInTheDocument();
    });

    it('without HOST_TRADE_RESTORE a deleted row offers no Restore, even with DELETE', async () => {
        permissions.value = [PermissionEnum.HOST_TRADE_DELETE];
        renderList(<HostTradesPage />, items);
        const deleted = await row('Proveedor Borrado');
        expect(deleted.getByText('Borrado')).toBeInTheDocument();
        expect(deleted.queryByRole('button', { name: /^Restaurar/ })).toBeNull();
    });

    it('with HOST_TRADE_RESTORE alone the deleted row still offers Restore', async () => {
        permissions.value = [PermissionEnum.HOST_TRADE_RESTORE];
        renderList(<HostTradesPage />, items);
        const deleted = await row('Proveedor Borrado');
        expect(deleted.getByRole('button', { name: /^Restaurar/ })).toBeInTheDocument();
        expect(deleted.queryByRole('button', { name: /^Eliminar/ })).toBeNull();
    });

    it('restores the row and the list updates by itself', async () => {
        renderList(<HostTradesPage />, items);
        await restore('Proveedor Borrado');
        await waitFor(async () =>
            expect(
                (await row('Proveedor Borrado')).queryByRole('button', { name: /^Restaurar/ })
            ).toBeNull()
        );
        expect(
            (await row('Proveedor Borrado')).getByRole('button', { name: /^Eliminar/ })
        ).toBeInTheDocument();
        expect(restoreCalls()).toEqual([
            {
                path: `/api/v1/admin/host-trades/${DELETED_ID}/restore`,
                method: 'POST',
                body: {}
            }
        ]);
    });

    it('when somebody else had restored it, shows it active and no error', async () => {
        renderList(<HostTradesPage />, items);
        await row('Proveedor Borrado');
        deletedAt = null;
        onRestore = () => undefined;
        await restore('Proveedor Borrado');
        await waitFor(async () =>
            expect(
                (await row('Proveedor Borrado')).getByRole('button', { name: /^Eliminar/ })
            ).toBeInTheDocument()
        );
        expect(addToast.mock.calls).toEqual([
            [expect.objectContaining({ message: 'Está activo de nuevo', variant: 'success' })]
        ]);
    });

    it('on an API error shows the reason and the row is still deleted', async () => {
        renderList(<HostTradesPage />, items);
        await row('Proveedor Borrado');
        onRestore = () => {
            throw new Error('No se pudo restaurar: falta un permiso');
        };
        await restore('Proveedor Borrado');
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
        const deleted = await row('Proveedor Borrado');
        expect(deleted.getByRole('button', { name: /^Restaurar/ })).toBeInTheDocument();
    });
});

describe('restoring in the moderation-terms list', () => {
    const items = () => [
        moderationTerm(DELETED_ID, 'palabrota', deletedAt),
        moderationTerm(LIVE_ID, 'aceptable', null)
    ];

    beforeEach(() => {
        vi.clearAllMocks();
        deletedAt = NOW;
        onRestore = () => {
            deletedAt = null;
        };
        permissions.value = [PermissionEnum.MODERATION_TERM_RESTORE];
    });

    it('offers the deleted term Restore and the live term nothing', async () => {
        renderList(<ModerationTermsPage />, items);
        const deleted = await row('palabrota');
        expect(deleted.getByText('Borrado')).toBeInTheDocument();
        expect(deleted.getByRole('button', { name: 'Restaurar palabrota' })).toBeInTheDocument();
        expect(deleted.queryByRole('button', { name: /^Eliminar/ })).toBeNull();

        const live = await row('aceptable');
        expect(live.queryByRole('button', { name: /^Restaurar/ })).toBeNull();
        expect(live.queryByRole('button', { name: /^Eliminar/ })).toBeNull();
    });

    it('with only MODERATION_TERM_DELETE a deleted term offers no Restore', async () => {
        permissions.value = [PermissionEnum.MODERATION_TERM_DELETE];
        renderList(<ModerationTermsPage />, items);
        const deleted = await row('palabrota');
        expect(deleted.getByText('Borrado')).toBeInTheDocument();
        expect(deleted.queryByRole('button', { name: /^Restaurar/ })).toBeNull();
    });

    it('the confirmation says the restored term filters texts again immediately', async () => {
        renderList(<ModerationTermsPage />, items);
        fireEvent.click((await row('palabrota')).getByRole('button', { name: /^Restaurar/ }));
        const dialog = screen.getByTestId('restore-confirm-dialog');
        expect(dialog.textContent).toContain('filtra'); // wait for exact copy below
        expect(dialog.textContent).toContain('vuelve a filtrar textos en el acto');
    });

    it('restores the term and the list updates by itself', async () => {
        renderList(<ModerationTermsPage />, items);
        await restore('palabrota');
        await waitFor(async () =>
            expect(
                (await row('palabrota')).queryByRole('button', { name: /^Restaurar/ })
            ).toBeNull()
        );
        expect(restoreCalls()).toEqual([
            { path: `/api/v1/admin/content-moderation/terms/${DELETED_ID}/restore`, method: 'POST' }
        ]);
    });

    it('on an API error shows the reason and the term is still deleted', async () => {
        renderList(<ModerationTermsPage />, items);
        await row('palabrota');
        onRestore = () => {
            throw new Error('No se pudo restaurar: falta un permiso');
        };
        await restore('palabrota');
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
        const deleted = await row('palabrota');
        expect(deleted.getByRole('button', { name: /^Restaurar/ })).toBeInTheDocument();
    });
});
