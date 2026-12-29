/** The proposal list mounted on its real route, over a stubbed API (HOS-3307). */

import { type CommercialProposalStatus, PermissionEnum } from '@repo/schemas';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ProposalStatusBadge } from '@/features/billing-proposals/components/ProposalStatusBadge';
import { ApiError } from '@/lib/errors';
import { Route } from '@/routes/_authed/clientes/propuestas/index';
import { createTestQueryClient } from '../../helpers/create-test-query-client';
import { renderWithProviders } from '../../helpers/render-with-providers';
import { mountListRoute } from '../mount-list-route';

vi.unmock('@tanstack/react-router');
vi.unmock('@/hooks/use-translations');
vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({
        children,
        actions
    }: {
        readonly children: React.ReactNode;
        readonly actions: React.ReactNode;
    }) => (
        <>
            {actions}
            {children}
        </>
    )
}));
const auth = vi.hoisted(() => ({ permissions: [] as string[] }));
vi.mock('@/hooks/use-user-permissions', () => ({
    useUserPermissions: () => auth.permissions
}));
const fetchApi = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/lib/api/client')>()),
    fetchApi
}));

const ID = '11111111-1111-4111-8111-111111111111';
const row = {
    id: ID,
    number: 42,
    status: 'EXPIRED',
    showsOutcome: null,
    recipientName: 'Ana Gómez',
    recipientEmail: 'ana@example.test',
    recipientCompany: 'Cabañas del Río',
    verticals: ['partner', 'accommodation'],
    amountMinor: 12_345_600,
    currency: 'ARS',
    cycle: 'annual',
    versionNumber: 3,
    validUntil: '2026-12-15',
    // 23:30 of the 1st in Argentina, already the 2nd in UTC.
    lastSentAt: new Date('2026-12-02T02:30:00.000Z'),
    lastSendStatus: 'bounced',
    erasedAt: null,
    updatedAt: new Date('2026-12-04T02:15:00.000Z')
};
const answer = (items: readonly unknown[], total = items.length) =>
    fetchApi.mockResolvedValue({
        data: { items, pagination: { page: 1, pageSize: 20, total, totalPages: 1 } },
        status: 200
    });

const user = userEvent.setup({ delay: null });
const validate = (search: Record<string, unknown>) => {
    const validator = Route.options.validateSearch;
    if (typeof validator !== 'function') throw new Error('Missing search validator');
    return validator({ ...search, __TSearchSchemaInput__: 'TSearchSchemaInput' });
};

function mount(url = '/clientes/propuestas') {
    const Page = Route.options.component;
    if (!Page) throw new Error('Missing page');
    const client = createTestQueryClient();
    return mountListRoute({
        path: '/clientes/propuestas/',
        url,
        component: () => (
            <QueryClientProvider client={client}>
                <Page />
            </QueryClientProvider>
        ),
        validateSearch: validate
    });
}
const lastPath = () =>
    new URL(`http://x${(fetchApi.mock.calls.at(-1)?.[0] as { path: string }).path}`);
const lastQuery = () => Object.fromEntries(lastPath().searchParams);

beforeEach(() => {
    auth.permissions = [PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE];
    fetchApi.mockReset();
    answer([row]);
});

describe('columns', () => {
    it('should show a proposal in its columns', async () => {
        mount();
        await screen.findByText('P-0042');
        const headers = screen.getAllByRole('columnheader').map((cell) => cell.textContent);
        const cells = screen.getAllByRole('cell').map((cell) => cell.textContent);
        expect(headers).toEqual([
            'Número',
            'Destinatario',
            'Verticales',
            'Total',
            'Versión',
            'Estado',
            'Válida hasta',
            'Último envío',
            'Actualizada'
        ]);
        expect(cells.map((text) => text?.replace(/\s/g, ' '))).toEqual([
            'P-0042',
            'Ana GómezCabañas del Río',
            'Socios comerciales, Alojamientos',
            '$ 123.456,00 ARSAnual',
            '3',
            'Vencida',
            '15/12/2026',
            '01/12/2026Rebotó',
            '03/12/2026, 23:15'
        ]);
    });

    it('should replace the recipient of an erased proposal and keep its answer (AC-7.2)', async () => {
        answer([
            {
                ...row,
                status: 'ERASED',
                showsOutcome: 'REJECTED',
                recipientName: '',
                recipientEmail: '',
                recipientCompany: null,
                erasedAt: new Date('2026-12-05T12:00:00.000Z')
            }
        ]);
        mount();
        const line = (await screen.findByText('P-0042')).closest('tr') as HTMLElement;
        expect(within(line).getByText('Datos personales borrados')).toBeInTheDocument();
        expect(within(line).getByText('Datos borrados')).toBeInTheDocument();
        expect(within(line).getByText('Rechazada')).toBeInTheDocument();
        expect(within(line).getByText(/123\.456,00/)).toBeInTheDocument();
    });

    it('should link the settings', async () => {
        mount();
        expect(await screen.findByRole('link', { name: 'Ajustes de propuestas' })).toHaveAttribute(
            'href',
            '/clientes/propuestas/ajustes'
        );
        expect(screen.getByRole('link', { name: 'Nueva propuesta' })).toHaveAttribute(
            'href',
            '/clientes/propuestas/new'
        );
    });
});

describe('filters in the address', () => {
    it('should ask for what the address says', async () => {
        mount('/clientes/propuestas?q=ana&status=ISSUED&page=3&pageSize=50');
        await screen.findByText('P-0042');
        expect(lastQuery()).toEqual({ page: '3', pageSize: '50', status: 'ISSUED', q: 'ana' });
        expect(screen.getByRole('searchbox', { name: 'Buscar' })).toHaveValue('ana');
        expect(screen.getByRole('combobox', { name: 'Estado' })).toHaveValue('ISSUED');
    });

    it('should ignore values the list does not know', () => {
        expect(validate({ page: '-1', pageSize: '9999', status: 'SOLD', other: 'x' })).toEqual({
            page: 1,
            pageSize: 20,
            status: undefined,
            q: undefined
        });
    });

    it('should write the status and go back to the first page', async () => {
        const history = mount('/clientes/propuestas?page=3');
        await screen.findByText('P-0042');
        fireEvent.change(screen.getByRole('combobox', { name: 'Estado' }), {
            target: { value: 'DRAFT' }
        });
        await waitFor(() => expect(lastQuery()).toMatchObject({ status: 'DRAFT', page: '1' }));
        expect(history.location.search).toContain('status=DRAFT');
    });

    it('should search once, after the person stops typing', async () => {
        const history = mount('/clientes/propuestas?page=3');
        await screen.findByText('P-0042');
        const before = fetchApi.mock.calls.length;
        await user.type(screen.getByRole('searchbox', { name: 'Buscar' }), 'río');
        expect(fetchApi).toHaveBeenCalledTimes(before);
        await waitFor(() => expect(lastQuery()).toMatchObject({ q: 'río', page: '1' }));
        expect(fetchApi).toHaveBeenCalledTimes(before + 1);
        expect(new URLSearchParams(history.location.search).get('q')).toBe('río');
    });

    it('should keep the text still being typed when the status changes', async () => {
        mount();
        await screen.findByText('P-0042');
        fireEvent.change(screen.getByRole('searchbox', { name: 'Buscar' }), {
            target: { value: 'ana' }
        });
        fireEvent.change(screen.getByRole('combobox', { name: 'Estado' }), {
            target: { value: 'DRAFT' }
        });
        await waitFor(() => expect(lastQuery()).toMatchObject({ q: 'ana', status: 'DRAFT' }));
    });
});

it('should go to the first page when a new search is still being typed', async () => {
    answer([row], 45);
    mount();
    await screen.findByText('P-0042');
    fireEvent.change(screen.getByRole('searchbox', { name: 'Buscar' }), {
        target: { value: 'ana' }
    });
    fireEvent.click(screen.getByRole('button', { name: /siguiente/i }));
    await waitFor(() => expect(lastQuery()).toMatchObject({ q: 'ana', page: '1' }));
});

describe('states', () => {
    it('should explain what a proposal is when there are none', async () => {
        answer([]);
        mount();
        expect(await screen.findByText(/Una propuesta es un PDF/)).toBeInTheDocument();
        expect(screen.queryByRole('table')).not.toBeInTheDocument();
    });

    it('should offer to clear the filters when they match nothing', async () => {
        answer([]);
        const history = mount('/clientes/propuestas?q=nadie&status=DRAFT&page=2');
        const clear = await screen.findByRole('button', { name: /filtros/i });
        expect(screen.queryByText(/Una propuesta es un PDF/)).not.toBeInTheDocument();
        await user.click(clear);
        await waitFor(() => expect(lastQuery()).toEqual({ page: '1', pageSize: '20' }));
        expect(screen.getByRole('searchbox', { name: 'Buscar' })).toHaveValue('');
        expect(history.location.search).not.toMatch(/q=|status=/);
    });

    it('should offer to try again after an error', async () => {
        fetchApi.mockRejectedValueOnce(new ApiError('boom', { status: 500 }));
        mount();
        const alert = await screen.findByRole('alert');
        expect(screen.queryByText(/Una propuesta es un PDF/)).not.toBeInTheDocument();
        await user.click(within(alert).getByRole('button'));
        expect(await screen.findByText('P-0042')).toBeInTheDocument();
    });

    it('should not show the empty text while loading', async () => {
        fetchApi.mockReturnValue(new Promise(() => undefined));
        mount();
        expect(await screen.findByRole('table')).toBeInTheDocument();
        expect(screen.queryByText(/Una propuesta es un PDF/)).not.toBeInTheDocument();
    });

    it('should not say there are no results while they are loading', async () => {
        answer([]);
        mount('/clientes/propuestas?status=DRAFT');
        const noResults = () => screen.queryByRole('button', { name: /filtros/i });
        await waitFor(() => expect(noResults()).toBeInTheDocument());
        fetchApi.mockReturnValue(new Promise(() => undefined));
        fireEvent.change(screen.getByRole('combobox', { name: 'Estado' }), {
            target: { value: 'ISSUED' }
        });
        await waitFor(() => expect(noResults()).not.toBeInTheDocument());
        expect(lastQuery()).toMatchObject({ status: 'ISSUED' });
    });

    it('should keep the previous rows, marked as old, while the next page loads', async () => {
        answer([row], 45);
        mount();
        await screen.findByText('P-0042');
        fetchApi.mockReturnValue(new Promise(() => undefined));
        await user.click(screen.getByRole('button', { name: /siguiente/i }));
        await waitFor(() => expect(lastQuery()).toMatchObject({ page: '2' }));
        const rows = screen.getByText('P-0042').closest('tbody');
        expect(rows).toHaveAttribute('aria-busy', 'true');
    });

    it('should ask for nothing without the permission (AC-5.3)', async () => {
        auth.permissions = [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT];
        mount();
        expect(await screen.findByRole('alert')).toHaveTextContent('No tenés permiso');
        expect(fetchApi).not.toHaveBeenCalled();
    });
});

it('should change the page and the page size', async () => {
    answer([row], 45);
    mount();
    await screen.findByText('P-0042');
    await user.click(screen.getByRole('button', { name: /siguiente/i }));
    await waitFor(() => expect(lastQuery()).toMatchObject({ page: '2', pageSize: '20' }));
    await user.selectOptions(screen.getByRole('combobox', { name: /filas|página/i }), '50');
    await waitFor(() => expect(lastQuery()).toMatchObject({ page: '1', pageSize: '50' }));
});

it.each([
    ['CONVERTED', 'Convertida', 'CheckCircleIcon'],
    ['ERASED', 'Datos borrados', 'DeleteIcon'],
    ['DRAFT', 'Borrador', 'EditIcon'],
    ['ACCEPTED', 'Aceptada', 'CheckCircleIcon'],
    ['REJECTED', 'Rechazada', 'CancelIcon'],
    ['EXPIRED', 'Vencida', 'ClockIcon'],
    ['ISSUED', 'Emitida', 'FileTextIcon']
] as const satisfies readonly (readonly [
    CommercialProposalStatus,
    string,
    string
])[])('should tell %s with a text and an icon, not only a color', (status, text, icon) => {
    renderWithProviders(<ProposalStatusBadge status={status} />);
    const badge = screen.getByText(text);
    expect(within(badge).getByTestId(`icon-${icon}`)).toBeInTheDocument();
});
