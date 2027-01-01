import { LifecycleStatusEnum, OwnerPromotionDiscountTypeEnum } from '@repo/schemas';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/ui/ToastProvider';
import type { OwnerPromotion } from '@/features/owner-promotions/types';
import { fetchApi } from '@/lib/api/client';
import { Route } from '@/routes/_authed/clientes/promociones';
import { mountListRoute } from '../../../features/mount-list-route';
import { createTestQueryClient } from '../../../helpers/create-test-query-client';

vi.unmock('@tanstack/react-router');
vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));
vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children }: { readonly children: React.ReactNode }) => children
}));

afterEach(() => vi.restoreAllMocks());

function mount(overrides: Partial<OwnerPromotion>) {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    const item: OwnerPromotion = {
        id: 'promo',
        slug: 'promo',
        title: 'Promo de prueba',
        description: null,
        ownerId: 'owner',
        ownerName: 'Ana',
        entityType: 'accommodation',
        entityId: 'listing',
        entityName: 'La ficha',
        discountType: OwnerPromotionDiscountTypeEnum.PERCENTAGE,
        discountValue: 10,
        minNights: null,
        validFrom: '2025-01-01',
        validUntil: null,
        maxRedemptions: null,
        currentRedemptions: 0,
        lifecycleState: LifecycleStatusEnum.ACTIVE,
        createdAt: '2025-01-01',
        updatedAt: '2025-01-01',
        ...overrides
    };
    vi.mocked(fetchApi).mockResolvedValue({
        data: {
            success: true,
            data: {
                items: [item],
                pagination: { total: 1, page: 1, pageSize: 20, totalPages: 1 }
            }
        }
    } as Awaited<ReturnType<typeof fetchApi>>);
    const Page = Route.options.component;
    if (!Page) throw new Error('Missing owner promotions page');
    const client = createTestQueryClient();
    mountListRoute({
        path: '/clientes/promociones',
        url: '/clientes/promociones',
        validateSearch: () => ({}),
        component: () => (
            <QueryClientProvider client={client}>
                <ToastProvider>
                    <Page />
                </ToastProvider>
            </QueryClientProvider>
        )
    });
    // The first mount of the file pays for a cold table: the default second is not enough in CI.
    return screen.findByRole('row', { name: /Promo de prueba/ }, { timeout: 5_000 }).then(within);
}

it.each([
    ['accommodation', '/catalogo/alojamientos/listing'],
    ['venue', '/catalogo/comer-y-salir/listing'],
    ['experience', '/catalogo/experiencias/listing']
] as const)('links an active owner and a %s listing', async (entityType, href) => {
    const row = await mount({ entityType, ownerExists: true });
    expect(row.getByRole('link', { name: 'Ana' })).toHaveAttribute(
        'href',
        '/clientes/usuarios/owner'
    );
    expect(row.getByRole('link', { name: 'La ficha' })).toHaveAttribute('href', href);
});

it('shows that an owner-wide promotion covers all accommodations', async () => {
    const row = await mount({ entityId: null, entityName: null });
    expect(row.getByText('Todos los alojamientos del propietario')).toBeVisible();
    expect(row.queryByText('Alojamiento borrado')).not.toBeInTheDocument();
});

it('does not advertise sorting in the promotions table', async () => {
    await mount({});
    for (const header of screen.getAllByRole('columnheader')) {
        expect(within(header).queryByRole('button')).not.toBeInTheDocument();
    }
});

it('shows a deleted listing without linking to it', async () => {
    const row = await mount({ entityName: null });
    expect(row.getByText('Alojamiento borrado')).toBeVisible();
    expect(row.getAllByRole('link')).toHaveLength(1);
});

it('links a living owner without a name', async () => {
    const row = await mount({ ownerExists: true, ownerName: null });
    expect(row.getByRole('link', { name: 'Persona sin nombre' })).toHaveAttribute(
        'href',
        '/clientes/usuarios/owner'
    );
});

it('shows a deleted owner without linking to them', async () => {
    const row = await mount({ ownerExists: false, ownerName: null });
    expect(row.getByText('Cuenta borrada')).toBeVisible();
    expect(row.getAllByRole('link')).toHaveLength(1);
});

it('says whose promotion is about to be deleted', async () => {
    const row = await mount({ ownerExists: true });
    fireEvent.click(row.getByRole('button', { name: 'Eliminar' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('Promo de prueba');
    expect(dialog).toHaveTextContent('Es de: Ana');
    expect(within(dialog).queryByRole('link')).not.toBeInTheDocument();
});
