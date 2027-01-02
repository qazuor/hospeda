import { fireEvent, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { fetchApi } from '@/lib/api/client';
import { Route } from '@/routes/_authed/clientes/pagos-manuales';
import { customer, mountInsight, pageResponse } from './insight-test-helpers';

vi.unmock('@tanstack/react-router');
vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));
vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children }: { children: React.ReactNode }) => children
}));

const path = '/clientes/pagos-manuales';
const row = {
    id: customer.id,
    subscriptionId: customer.id,
    customer,
    source: 'MANUAL',
    state: 'MANUAL_AWAITING',
    periodStart: '2026-12-01T03:00:00Z',
    dueAt: '2026-12-10T03:00:00Z',
    amountMinor: 120000,
    amountKind: 'EXPECTED',
    inReview: false
};

it('requests manual charges by due date and displays the four status choices and dates', async () => {
    vi.mocked(fetchApi).mockResolvedValue(pageResponse([row]));
    mountInsight(Route, `${path}?tab=manual`);
    const table = await screen.findByRole('table');
    expect(within(table).getByText('Período')).toBeVisible();
    expect(within(table).getByText('Vence')).toBeVisible();
    expect(within(table).getByText('01/12/2026')).toBeVisible();
    expect(within(table).getByText('10/12/2026')).toBeVisible();
    expect(fetchApi).toHaveBeenCalledWith(
        expect.objectContaining({
            path: expect.stringMatching(
                /charges\?state=MANUAL_AWAITING&source=MANUAL&inReview=false&sort=dueAt/
            )
        })
    );
    const filter = screen.getByRole('combobox', { name: 'Estado' });
    expect(
        within(filter)
            .getAllByRole('option')
            .map((option) => option.textContent)
    ).toEqual(['Esperando pago', 'Declarada impaga', 'Registrada', 'En revisión']);
    fireEvent.change(filter, { target: { value: 'MANUAL_UNPAID' } });
    await vi.waitFor(() =>
        expect(fetchApi).toHaveBeenCalledWith(
            expect.objectContaining({ path: expect.stringContaining('state=MANUAL_UNPAID') })
        )
    );
});

it('links directly to the installment anchor', async () => {
    vi.mocked(fetchApi).mockResolvedValue(pageResponse([row]));
    mountInsight(Route, `${path}?tab=manual`);
    expect(await screen.findByRole('link', { name: customer.displayName })).toHaveAttribute(
        'href',
        `/clientes/suscripciones/${customer.id}#pagos-manuales`
    );
});

it('labels expected amounts and never invents a missing open price', async () => {
    vi.mocked(fetchApi).mockResolvedValue(
        pageResponse([row, { ...row, id: `${row.id}-2`, amountMinor: null }])
    );
    mountInsight(Route, `${path}?tab=manual`);
    const table = await screen.findByRole('table');
    expect(within(table).getAllByText('Previsto')).toHaveLength(2);
    expect(within(table).getByText(/1\.200/)).toBeVisible();
    expect(within(table).getByText('Sin datos')).toBeVisible();
});

it('leaves an unknown registered amount unknown and marks unallocated review transfers', async () => {
    vi.mocked(fetchApi).mockImplementation(async ({ path: url }) =>
        pageResponse([
            url.includes('inReview=true')
                ? {
                      ...row,
                      state: 'PAID',
                      amountMinor: null,
                      amountKind: 'IN_REVIEW',
                      periodStart: null,
                      inReview: true
                  }
                : { ...row, state: 'PAID', amountMinor: null, amountKind: 'UNKNOWN' }
        ])
    );
    mountInsight(Route, `${path}?tab=manual&state=PAID`);
    expect(await screen.findByText('Sin datos')).toBeVisible();
    expect(screen.queryByText('Previsto')).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('combobox', { name: 'Estado' }), {
        target: { value: 'review' }
    });
    expect(await screen.findByText('Sin monto')).toBeVisible();
});

it('keeps unpaid usable while manual charges fail and retries manual charges', async () => {
    vi.mocked(fetchApi).mockImplementation(async ({ path: url }) => {
        if (url.includes('/charges')) throw new Error('Offline');
        return pageResponse([]);
    });
    mountInsight(Route, `${path}?tab=manual`);
    fireEvent.click(await screen.findByRole('button', { name: 'Reintentar' }));
    await vi.waitFor(() => expect(fetchApi).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByRole('link', { name: 'Impagos' }));
    expect(await screen.findByText('Nadie debe hoy.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Reintentar' })).not.toBeInTheDocument();
});

it.each([
    ['MANUAL_AWAITING', 'Sin fecha límite'],
    ['MANUAL_UNPAID', 'No corresponde'],
    ['PAID', 'No corresponde']
])('says why a %s installment has no due date', async (state, text) => {
    vi.mocked(fetchApi).mockResolvedValue(pageResponse([{ ...row, state, dueAt: null }]));
    mountInsight(Route, `${path}?tab=manual`);
    const table = await screen.findByRole('table');
    expect(within(table).getByText(text)).toBeVisible();
    expect(within(table).queryByText('Sin datos')).not.toBeInTheDocument();
});

it('says an account is closed instead of its placeholder name (HOS-4624)', async () => {
    const closed = {
        ...customer,
        displayName: 'deleted-user',
        email: `deleted-${customer.id}@pseudonym.invalid`
    };
    vi.mocked(fetchApi).mockResolvedValue(pageResponse([{ ...row, customer: closed }]));
    mountInsight(Route, `${path}?tab=manual`);
    expect(await screen.findByRole('link', { name: 'Cuenta borrada' })).toBeVisible();
    expect(screen.queryByText(/deleted-user/)).not.toBeInTheDocument();
});
