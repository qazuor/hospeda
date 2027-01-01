import { fireEvent, screen, waitFor, within } from '@testing-library/react';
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

const id = 'be7aa24c-8e7b-4c08-93c9-748b552bd001';
const overdue = {
    id,
    customer,
    plan: 'Plan mensual',
    planId: null,
    vertical: null,
    state: 'overdue',
    cause: 'ARREARS',
    amountMinor: null,
    since: null,
    suspendsAt: null
};

it('writes the overdue filter to the address and API, keeps unknown past-due amounts, and links to the subscription', async () => {
    vi.mocked(fetchApi).mockImplementation(async ({ path }) =>
        pageResponse(
            path.includes('state=overdue')
                ? [overdue]
                : [
                      {
                          ...overdue,
                          state: 'grace',
                          amountMinor: 120000,
                          since: '2026-12-27T18:30:00Z',
                          suspendsAt: '2027-01-03T18:30:00Z'
                      },
                      { ...overdue, id: customer.id, state: 'suspended', cause: 'CHARGEBACK' }
                  ]
        )
    );
    const history = mountInsight(Route, '/clientes/pagos-manuales');
    expect(await screen.findByText(/Fecha de suspensión:.*15:30/)).toBeVisible();
    expect(screen.getByRole('row', { name: /En gracia/ })).toBeVisible();
    expect(screen.getByRole('row', { name: /Suspendida/ })).toBeVisible();
    expect(screen.getByText('Contracargo')).toBeVisible();
    fireEvent.change(screen.getByRole('combobox', { name: 'Estado' }), {
        target: { value: 'overdue' }
    });
    const row = await screen.findByRole('row', { name: /Cobro atrasado/ });
    expect(within(row).getAllByText('Sin datos')).toHaveLength(2);
    expect(within(row).getByRole('link', { name: customer.displayName })).toHaveAttribute(
        'href',
        `/clientes/suscripciones/${id}`
    );
    expect(history.location.search).toContain('state=overdue');
    expect(history.location.search).toContain('tab=unpaid');
});

it('distinguishes loading, empty, filtered empty, and error while retaining rows on page changes', async () => {
    let completeInitial: (value: ReturnType<typeof pageResponse>) => void = () => {};
    const initial = new Promise<ReturnType<typeof pageResponse>>((resolve) => {
        completeInitial = resolve;
    });
    let completePage: (value: ReturnType<typeof pageResponse>) => void = () => {};
    vi.mocked(fetchApi).mockImplementation(({ path }) => {
        if (path.includes('state=suspended')) return Promise.reject(new Error('Offline'));
        if (path.includes('state=grace')) return Promise.resolve(pageResponse([]));
        if (path.includes('page=2'))
            return new Promise((resolve) => {
                completePage = resolve;
            });
        return initial;
    });
    mountInsight(Route, '/clientes/pagos-manuales');
    expect(await screen.findByText(/Cargando/)).toBeVisible();
    completeInitial(pageResponse([overdue], 21));
    await screen.findByRole('link', { name: customer.displayName });
    fireEvent.click(screen.getByRole('button', { name: 'Siguiente' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Siguiente' })).toBeDisabled());
    expect(screen.getByText(customer.displayName)).toBeVisible();
    await waitFor(() =>
        expect(fetchApi).toHaveBeenCalledWith(
            expect.objectContaining({ path: expect.stringContaining('page=2') })
        )
    );
    completePage(pageResponse([], 0, 2));
    expect(await screen.findByText('Nadie debe hoy.')).toBeVisible();
    const filter = screen.getByRole('combobox', { name: 'Estado' });
    fireEvent.change(filter, { target: { value: 'grace' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Limpiar filtros' }));
    expect(await screen.findByRole('link', { name: customer.displayName })).toBeVisible();
    fireEvent.change(filter, { target: { value: 'suspended' } });
    expect(await screen.findByRole('button', { name: 'Reintentar' })).toBeVisible();
});
