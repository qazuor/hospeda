import { InsightsChargeSchema } from '@repo/schemas';
import { redactSearchParams } from '@repo/utils';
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
import type { ChargeRow } from '@/features/billing-insights/hooks/useCharges';
import { cleanUmamiAddress } from '@/lib/analytics/umami-address';
import { fetchApi } from '@/lib/api/client';
import { toRouteTemplate } from '@/lib/sentry/sanitize-event';
import { Route } from '@/routes/_authed/clientes/cobros';

vi.unmock('@tanstack/react-router');
vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));
vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children }: { children: React.ReactNode }) => children
}));

const subId = 'be7aa24c-8e7b-4c08-93c9-748b552bd001';
const userId = 'be7aa24c-8e7b-4c08-93c9-748b552bd002';
const provider: ChargeRow = {
    id: 'be7aa24c-8e7b-4c08-93c9-748b552bd003',
    source: 'PROVIDER',
    method: 'CARD',
    subscriptionId: subId,
    addonInstanceId: null,
    customer: { id: userId, displayName: 'Ana Test', email: null },
    internal: false,
    vertical: 'accommodation',
    concept: 'Plan mensual',
    state: 'PAID',
    reasonCode: null,
    amountMinor: 123456,
    amountKind: 'CREDITED',
    refundedMinor: 0,
    inReview: false,
    createdAt: '2026-03-29T10:00:00Z',
    creditedAt: '2026-04-01T01:30:00Z',
    undated: false,
    periodStart: null,
    dueAt: null
};
const addon: ChargeRow = {
    ...provider,
    id: 'be7aa24c-8e7b-4c08-93c9-748b552bd004',
    subscriptionId: null,
    addonInstanceId: 'be7aa24c-8e7b-4c08-93c9-748b552bd005',
    concept: 'Destacado',
    customer: { id: userId, displayName: 'Cliente de complemento', email: null }
};
const manual: ChargeRow = {
    ...provider,
    id: 'be7aa24c-8e7b-4c08-93c9-748b552bd006',
    source: 'MANUAL',
    method: 'MANUAL',
    concept: null,
    periodStart: '2026-03-01T10:00:00Z'
};

function page(rows: ChargeRow[], pageNumber = 1, total = rows.length) {
    const items = rows.map((row) => InsightsChargeSchema.parse(row));
    return {
        status: 200,
        data: {
            items,
            pagination: {
                page: pageNumber,
                pageSize: 20,
                total,
                totalPages: Math.ceil(total / 20),
                hasNextPage: pageNumber * 20 < total,
                hasPreviousPage: pageNumber > 1
            }
        }
    };
}

function mount(search = '') {
    const root = createRootRoute();
    const authed = createRoute({ getParentRoute: () => root, id: '_authed' });
    const list = Route.update({
        getParentRoute: () => authed,
        path: '/clientes/cobros',
        beforeLoad: () => {}
    } as Parameters<typeof Route.update>[0]);
    const siblings = [
        '/clientes/suscripciones/$subscriptionId',
        '/clientes/usuarios/$id',
        '/clientes/conciliacion'
    ].map((path) => createRoute({ getParentRoute: () => authed, path }));
    const history = createMemoryHistory({ initialEntries: [`/clientes/cobros${search}`] });
    const router = createRouter({
        routeTree: root.addChildren([authed.addChildren([list, ...siblings])]),
        history
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
        <QueryClientProvider client={client}>
            <ToastProvider>
                <RouterProvider router={router as never} />
            </ToastProvider>
        </QueryClientProvider>
    );
    return history;
}

beforeEach(() => {
    vi.mocked(fetchApi).mockReset();
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});

it('shows unified results in server order with reliable dates and no visible UUID', async () => {
    vi.mocked(fetchApi).mockResolvedValue(
        page([
            provider,
            { ...addon, creditedAt: null, state: 'PENDING', amountKind: 'EXPECTED' },
            { ...manual, creditedAt: null, undated: true, customer: null, internal: true }
        ])
    );
    mount();
    expect(await screen.findByText('Plan mensual')).toBeVisible();
    expect(screen.getAllByRole('columnheader').map((node) => node.textContent)).toEqual([
        'Fecha',
        'Cliente',
        'Concepto',
        'Monto',
        'Estado',
        'Método'
    ]);
    const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1);
    expect(rows.map((row) => within(row).getAllByRole('cell')[0].textContent)).toEqual([
        '31/03/2026',
        '29/03/2026Creado',
        'Sin fecha confiable'
    ]);
    expect(within(rows[1]).getByText('Complemento de una vez')).toBeVisible();
    expect(within(rows[1]).getByText('Previsto')).toBeVisible();
    expect(within(rows[2]).getByText('Cuota manual')).toBeVisible();
    expect(within(rows[2]).getByText('Sin cliente')).toBeVisible();
    expect(within(rows[2]).getByText('Interna')).toBeVisible();
    expect(screen.getByRole('table')).not.toHaveTextContent(subId);
    expect(fetchApi).toHaveBeenCalledWith(
        expect.objectContaining({
            path: '/api/v1/admin/billing-insights/charges?sort=date&page=1&pageSize=20',
            schema: expect.objectContaining({ safeParse: expect.any(Function) })
        })
    );
});

const stateLabels = {
    CHARGED_BACK: 'Contracargo',
    PAID: 'Pagado',
    PARTIALLY_REFUNDED: 'Devuelto en parte',
    REFUNDED: 'Devuelto',
    RETRYING: 'Rechazado, en reintento',
    PENDING: 'Pendiente',
    FAILED: 'Fallido',
    MANUAL_AWAITING: 'Esperando pago (manual)',
    MANUAL_UNPAID: 'Declarada impaga (manual)'
} satisfies Record<NonNullable<ChargeRow['state']>, string>;

it('labels every wire state and both payment methods', async () => {
    const states = InsightsChargeSchema.shape.state.unwrap().options;
    vi.mocked(fetchApi).mockResolvedValue(
        page(
            states.map((state, index) => ({
                ...(state.startsWith('MANUAL_') ? manual : provider),
                state,
                id: `be7aa24c-8e7b-4c08-93c9-748b552bd01${index}`
            }))
        )
    );
    mount();
    expect(await screen.findByRole('cell', { name: 'Pagado' })).toBeVisible();
    for (const state of states)
        expect(screen.getByRole('cell', { name: stateLabels[state] })).toBeVisible();
    expect(screen.getAllByRole('cell', { name: 'Tarjeta' })).toHaveLength(7);
    expect(screen.getAllByRole('cell', { name: 'Manual' })).toHaveLength(2);
});

it('distinguishes a retrying rejection and translates reasons with a fallback', async () => {
    vi.mocked(fetchApi).mockResolvedValue(
        page([
            { ...provider, state: 'RETRYING', reasonCode: 'cc_rejected_insufficient_amount' },
            { ...addon, state: 'FAILED', reasonCode: 'future_provider_code' },
            { ...manual, state: 'PENDING' }
        ])
    );
    mount();
    expect(
        await screen.findByRole('cell', { name: 'Rechazado, en reintento Fondos insuficientes' })
    ).toBeVisible();
    expect(
        screen.getByRole('cell', { name: 'Fallido Rechazado (future_provider_code)' })
    ).toBeVisible();
    expect(screen.getByRole('cell', { name: 'Pendiente' })).toBeVisible();
});

it('shows gross and refunded amounts separately', async () => {
    vi.mocked(fetchApi).mockResolvedValue(
        page([{ ...provider, state: 'PARTIALLY_REFUNDED', refundedMinor: 23456 }])
    );
    mount();
    expect(await screen.findByText('$ 1.234,56')).toBeVisible();
    expect(screen.getByText('Devuelto $ 234,56')).toBeVisible();
});

it('links the subscription owner to the subscription and the addon owner to the user', async () => {
    vi.mocked(fetchApi).mockResolvedValue(page([provider, addon]));
    mount();
    expect(await screen.findByRole('link', { name: 'Ana Test' })).toHaveAttribute(
        'href',
        `/clientes/suscripciones/${subId}`
    );
    expect(screen.getByRole('link', { name: 'Cliente de complemento' })).toHaveAttribute(
        'href',
        `/clientes/usuarios/${userId}`
    );
});

it('links held payments and unallocated transfers to reconciliation', async () => {
    vi.mocked(fetchApi).mockResolvedValue(
        page([
            { ...provider, amountKind: 'IN_REVIEW', inReview: true, creditedAt: null },
            {
                ...manual,
                amountKind: 'IN_REVIEW',
                inReview: true,
                amountMinor: null,
                creditedAt: null
            }
        ])
    );
    mount();
    for (const link of await screen.findAllByRole('link', { name: 'En revisión' })) {
        expect(link).toHaveAttribute('href', '/clientes/conciliacion');
    }
    expect(screen.getAllByRole('link', { name: 'En revisión' })).toHaveLength(2);
    expect(screen.getByText('Pago manual sin asignar')).toBeVisible();
    expect(screen.getByText('Sin monto')).toBeVisible();
    expect(screen.getByText('$ 1.234,56')).toBeVisible();
});

it('shows missing manual amounts as unknown and preserves a real zero', async () => {
    vi.mocked(fetchApi).mockResolvedValue(
        page([
            { ...manual, amountMinor: null, amountKind: 'UNKNOWN' },
            { ...provider, amountMinor: 0 }
        ])
    );
    mount();
    expect(await screen.findByRole('cell', { name: 'Sin datos' })).toBeVisible();
    expect(screen.getAllByRole('cell', { name: /\$\s?0,00/ })).toHaveLength(1);
});

it('shows loading, error and retry to a truly empty result', async () => {
    let rejectPage: (value: Error) => void = () => {};
    vi.mocked(fetchApi)
        .mockImplementationOnce(
            () =>
                new Promise((_resolve, reject) => {
                    rejectPage = reject;
                })
        )
        .mockResolvedValueOnce(page([]));
    mount();
    expect(await screen.findByText('Cargando…')).toBeVisible();
    rejectPage(new Error('network'));
    expect(await screen.findByText('No pudimos cargar estos datos.')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(await screen.findByText('Todavía no hay cobros.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Limpiar filtros' })).not.toBeInTheDocument();
});

it('reads partial URL filters, recovers from filtered empty and keeps size when clearing', async () => {
    vi.mocked(fetchApi)
        .mockResolvedValueOnce(page([]))
        .mockResolvedValueOnce(page([provider]));
    const history = mount(
        '?q=missing&state=PAID&source=PROVIDER&vertical=accommodation&inReview=false&from=2026-03-01&to=2026-04-01&includeInternal=true&sort=dueAt&page=x&pageSize=15'
    );
    expect(await screen.findByText('Ningún cobro coincide con estos filtros.')).toBeVisible();
    expect(screen.getByRole('searchbox')).toHaveValue('missing');
    const url = vi.mocked(fetchApi).mock.lastCall?.[0].path;
    expect(Object.fromEntries(new URLSearchParams(url?.split('?')[1]))).toEqual({
        q: 'missing',
        state: 'PAID',
        source: 'PROVIDER',
        vertical: 'accommodation',
        inReview: 'false',
        from: '2026-03-01',
        to: '2026-04-01',
        includeInternal: 'true',
        sort: 'dueAt',
        page: '1',
        pageSize: '15'
    });
    fireEvent.click(screen.getByRole('button', { name: 'Limpiar filtros' }));
    expect(await screen.findByText('Plan mensual')).toBeVisible();
    const cleared = new URLSearchParams(history.location.search);
    expect(cleared.get('q')).toBeNull();
    expect(cleared.get('state')).toBeNull();
    expect(cleared.get('from')).toBeNull();
    expect(cleared.get('pageSize')).toBe('15');
    expect(screen.getByRole('searchbox')).toHaveValue('');
});

it('keeps stale rows visible and disables their actions through paging and sorting', async () => {
    let resolvePage: (value: ReturnType<typeof page>) => void = () => {};
    const pending = () =>
        new Promise<ReturnType<typeof page>>((resolve) => {
            resolvePage = resolve;
        });
    vi.mocked(fetchApi)
        .mockResolvedValueOnce(page([provider], 1, 22))
        .mockImplementationOnce(pending)
        .mockImplementationOnce(pending);
    const history = mount();
    expect(await screen.findByText('Plan mensual')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Siguiente' }));
    await waitFor(() => expect(new URLSearchParams(history.location.search).get('page')).toBe('2'));
    await waitFor(() =>
        expect(screen.getByRole('row', { name: /Plan mensual/ })).toHaveClass('opacity-50')
    );
    expect(screen.queryByRole('link', { name: 'Ana Test' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Siguiente' })).toBeDisabled();
    resolvePage(page([addon], 2, 22));
    expect(await screen.findByText('Destacado')).toBeVisible();
    fireEvent.change(screen.getByRole('combobox', { name: 'Ordenar por' }), {
        target: { value: 'dueAt' }
    });
    await waitFor(() =>
        expect(new URLSearchParams(history.location.search).get('sort')).toBe('dueAt')
    );
    expect(new URLSearchParams(history.location.search).get('page') ?? '1').toBe('1');
    expect(screen.getByText('Destacado')).toBeVisible();
    await waitFor(() => expect(fetchApi).toHaveBeenCalledTimes(3));
    resolvePage(page([provider]));
    expect(await screen.findByText('Plan mensual')).toBeVisible();
});

it('keeps searched text out of analytics, Sentry route names and API log URLs', () => {
    const query = '?q=person%40example.test&page=2';
    expect(cleanUmamiAddress({ value: `/clientes/cobros${query}` })).not.toContain('person');
    expect(toRouteTemplate(`/clientes/cobros${query}`)).toBe('/clientes/cobros');
    expect(toRouteTemplate(`/api/v1/admin/billing-insights/charges${query}`)).toBe(
        '/api/v1/admin/billing-insights/charges'
    );
    expect(
        redactSearchParams({ value: `/api/v1/admin/billing-insights/charges${query}` })
    ).not.toContain('person');
});

it('says an account is closed instead of its placeholder name (HOS-4624)', async () => {
    const email = `deleted-${userId}@pseudonym.invalid`;
    vi.mocked(fetchApi).mockResolvedValue(
        page([{ ...provider, customer: { id: userId, displayName: 'deleted-user', email } }])
    );
    mount();
    expect(await screen.findByText('Cuenta borrada')).toBeInTheDocument();
    expect(screen.queryByText(/deleted-user/)).not.toBeInTheDocument();
});
