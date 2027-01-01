import { type AdminAgreementListResponse, PermissionEnum, VerticalEnum } from '@repo/schemas';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AgreementStatusBadges } from '@/features/billing-agreements/components/AgreementStatusBadges';
import { ApiError } from '@/lib/errors';
import { Route } from '@/routes/_authed/clientes/acuerdos/index';
import { createTestQueryClient } from '../../helpers/create-test-query-client';
import { renderWithProviders } from '../../helpers/render-with-providers';
import { mountListRoute } from '../mount-list-route';

vi.unmock('@tanstack/react-router');
vi.unmock('@/hooks/use-translations');
vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children, actions }: { children: ReactNode; actions: ReactNode }) => (
        <>
            {actions}
            {children}
        </>
    )
}));
const auth = vi.hoisted(() => ({ permissions: [] as string[] }));
vi.mock('@/hooks/use-user-permissions', () => ({ useUserPermissions: () => auth.permissions }));
const fetchApi = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', async (original) => ({
    ...(await original<typeof import('@/lib/api/client')>()),
    fetchApi
}));

type Item = AdminAgreementListResponse['items'][number];
const row: Item = {
    agreementId: '11111111-1111-4111-8111-111111111111',
    tradeName: 'Cabañas del Río',
    customer: {
        userId: '22222222-2222-4222-8222-222222222222',
        email: 'ana@example.test',
        displayName: 'Ana Gómez'
    },
    status: 'ACTIVE',
    currentVersion: {
        versionId: '33333333-3333-4333-8333-333333333333',
        status: 'ACTIVE',
        paymentMethod: 'MANUAL',
        amountMinor: 12345600,
        cycle: 'annual',
        verticals: [VerticalEnum.PARTNER, VerticalEnum.ACCOMMODATION]
    },
    payerStatus: 'GRACE_PERIOD',
    createdAt: '2027-01-01T00:00:00.000Z'
};
const answer = (items: readonly Item[], total = items.length) =>
    fetchApi.mockResolvedValue({
        data: {
            items,
            pagination: { page: 1, pageSize: 20, total, totalPages: Math.ceil(total / 20) }
        },
        status: 200
    });
const user = userEvent.setup({ delay: null });
const validate = (search: Record<string, unknown>) => {
    const validator = Route.options.validateSearch;
    if (typeof validator !== 'function') throw new Error('Missing validator');
    return validator({ ...search, __TSearchSchemaInput__: 'TSearchSchemaInput' });
};
function mount(url = '/clientes/acuerdos') {
    const Page = Route.options.component;
    if (!Page) throw new Error('Missing page');
    const client = createTestQueryClient();
    return mountListRoute({
        path: '/clientes/acuerdos/',
        url,
        validateSearch: validate,
        component: () => (
            <QueryClientProvider client={client}>
                <Page />
            </QueryClientProvider>
        )
    });
}
const lastQuery = () =>
    Object.fromEntries(new URL(`http://x${fetchApi.mock.calls.at(-1)?.[0].path}`).searchParams);
beforeEach(() => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    auth.permissions = [PermissionEnum.BILLING_MANAGE_AGREEMENTS];
    fetchApi.mockReset();
    answer([row]);
});

describe('agreement list (AC-10.2)', () => {
    it('renders every column and the manual open installment without a problem label', async () => {
        mount();
        await screen.findByText(row.tradeName);
        expect(screen.getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual([
            'Nombre comercial',
            'Cliente',
            'Estado',
            'Método',
            'Importe',
            'Ciclo',
            'Verticales',
            'Estado del pagador'
        ]);
        expect(
            screen.getAllByRole('cell').map((cell) => cell.textContent?.replace(/\s/g, ' '))
        ).toEqual([
            row.tradeName,
            'Ana Gómezana@example.test',
            'Activo',
            'Pago manual',
            '$ 123.456,00 ARS',
            'Anual',
            'Partner, Alojamiento',
            'Cuota abierta'
        ]);
        expect(screen.getByRole('link', { name: row.tradeName })).toHaveAttribute(
            'href',
            `/clientes/acuerdos/${row.agreementId}`
        );
    });
    it('uses the API payer status for card payments, independently of version status', async () => {
        answer([
            {
                ...row,
                currentVersion: { ...row.currentVersion, paymentMethod: 'CARD' },
                payerStatus: 'SUSPENDED'
            }
        ]);
        mount();
        await screen.findByText(row.tradeName);
        expect(screen.getAllByRole('cell').at(-1)).toHaveTextContent('Suspendida');
        expect(screen.getAllByRole('cell')[3]).toHaveTextContent('Tarjeta');
        expect(screen.queryByText('Cuota abierta')).not.toBeInTheDocument();
    });
    it('does not call a card grace period an open installment', async () => {
        answer([{ ...row, currentVersion: { ...row.currentVersion, paymentMethod: 'CARD' } }]);
        mount();
        await screen.findByText(row.tradeName);
        expect(screen.queryByText('Cuota abierta')).not.toBeInTheDocument();
        expect(screen.getAllByRole('cell').at(-1)).toHaveTextContent('gracia');
    });
    it('shows the absence of a payer explicitly', async () => {
        answer([{ ...row, payerStatus: null }]);
        mount();
        expect(await screen.findByText('Sin pagador')).toBeInTheDocument();
    });
    it('links the settings and, once, the wizard that creates an agreement', async () => {
        mount();
        expect(
            await screen.findByRole('link', { name: 'Configuración de acuerdos' })
        ).toHaveAttribute('href', '/clientes/acuerdos/ajustes');
        expect(screen.getByRole('link', { name: 'Nuevo acuerdo' })).toHaveAttribute(
            'href',
            '/clientes/acuerdos/nuevo'
        );
    });
});

describe('URL filters', () => {
    it('reads search, status and pagination from the address', async () => {
        mount('/clientes/acuerdos?q=ana&status=OFFERED&page=3&pageSize=50');
        await screen.findByText(row.tradeName);
        expect(lastQuery()).toEqual({ page: '3', pageSize: '50', status: 'OFFERED', q: 'ana' });
        expect(screen.getByRole('searchbox', { name: 'Buscar' })).toHaveValue('ana');
        expect(screen.getByRole('combobox', { name: 'Estado' })).toHaveValue('OFFERED');
    });
    it('normalizes malformed URL values', () => {
        expect(validate({ page: '-1', pageSize: '1000', status: 'BROKEN' })).toEqual({
            page: 1,
            pageSize: 20,
            status: undefined,
            q: undefined
        });
    });
    it('changes status and resets the page without losing the search draft', async () => {
        const history = mount('/clientes/acuerdos?page=3');
        await screen.findByText(row.tradeName);
        fireEvent.change(screen.getByRole('searchbox', { name: 'Buscar' }), {
            target: { value: 'ana' }
        });
        fireEvent.change(screen.getByRole('combobox', { name: 'Estado' }), {
            target: { value: 'ENDED' }
        });
        await waitFor(() =>
            expect(lastQuery()).toMatchObject({ q: 'ana', status: 'ENDED', page: '1' })
        );
        expect(history.location.search).toContain('status=ENDED');
    });
    it('goes back to the first page when only the status changes', async () => {
        mount('/clientes/acuerdos?page=3');
        await screen.findByText(row.tradeName);
        fireEvent.change(screen.getByRole('combobox', { name: 'Estado' }), {
            target: { value: 'ENDED' }
        });
        await waitFor(() => expect(lastQuery()).toMatchObject({ status: 'ENDED', page: '1' }));
    });
    it('debounces search and resets pagination', async () => {
        mount('/clientes/acuerdos?page=3');
        await screen.findByText(row.tradeName);
        const before = fetchApi.mock.calls.length;
        await user.type(screen.getByRole('searchbox', { name: 'Buscar' }), 'río');
        expect(fetchApi).toHaveBeenCalledTimes(before);
        await waitFor(() => expect(lastQuery()).toMatchObject({ q: 'río', page: '1' }));
        expect(fetchApi).toHaveBeenCalledTimes(before + 1);
    });
    it('changes page and page size', async () => {
        answer([row], 45);
        mount();
        await screen.findByText(row.tradeName);
        await user.click(screen.getByRole('button', { name: /siguiente/i }));
        await waitFor(() => expect(lastQuery()).toMatchObject({ page: '2', pageSize: '20' }));
        await user.selectOptions(screen.getByRole('combobox', { name: /filas|página/i }), '50');
        await waitFor(() => expect(lastQuery()).toMatchObject({ page: '1', pageSize: '50' }));
    });
});

describe('query states', () => {
    it('shows the empty state only after success', async () => {
        answer([]);
        mount();
        expect(await screen.findByText('Todavía no hay acuerdos comerciales.')).toBeInTheDocument();
    });
    it('offers to clear unmatched filters and resets the URL', async () => {
        answer([]);
        const history = mount('/clientes/acuerdos?q=nadie&status=ENDED&page=2');
        await user.click(await screen.findByRole('button', { name: /filtros/i }));
        await waitFor(() => expect(lastQuery()).toEqual({ page: '1', pageSize: '20' }));
        expect(history.location.search).not.toMatch(/q=|status=/);
    });
    it('maps errors without exposing raw messages and retries', async () => {
        fetchApi.mockRejectedValueOnce(new ApiError('internal private details', { status: 500 }));
        mount();
        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent('No se pudo completar la acción');
        expect(alert).not.toHaveTextContent('internal private details');
        await user.click(within(alert).getByRole('button', { name: 'Reintentar' }));
        expect(await screen.findByText(row.tradeName)).toBeInTheDocument();
    });
    it('does not show empty results while loading', async () => {
        fetchApi.mockReturnValue(new Promise(() => undefined));
        mount();
        expect(await screen.findByRole('table')).toBeInTheDocument();
        expect(screen.queryByText('Todavía no hay acuerdos comerciales.')).not.toBeInTheDocument();
    });
    it('does not read agreements without permission (AC-1.2)', async () => {
        auth.permissions = [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT];
        mount();
        await screen.findByRole('link', { name: 'Configuración de acuerdos' });
        expect(fetchApi).not.toHaveBeenCalled();
        expect(screen.queryByRole('table')).not.toBeInTheDocument();
    });
});

it.each([
    ['OFFERED', 'Ofrecido', 'FileTextIcon'],
    ['ACTIVE', 'Activo', 'CheckCircleIcon'],
    ['ENDED', 'Finalizado', 'ClockIcon'],
    ['WITHDRAWN', 'Retirado', 'CancelIcon']
] as const)('renders %s with text and an icon', (status, label, icon) => {
    renderWithProviders(<AgreementStatusBadges status={status} />);
    expect(within(screen.getByText(label)).getByTestId(`icon-${icon}`)).toBeInTheDocument();
});
