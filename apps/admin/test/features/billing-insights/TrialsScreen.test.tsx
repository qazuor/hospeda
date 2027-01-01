import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { fetchApi } from '@/lib/api/client';
import { Route } from '@/routes/_authed/clientes/pruebas';
import { customer, mountInsight, pageResponse } from './insight-test-helpers';

vi.unmock('@tanstack/react-router');
vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));
vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children }: { children: React.ReactNode }) => children
}));

const trial = {
    id: 'be7aa24c-8e7b-4c08-93c9-748b552bd003',
    customer,
    vertical: 'accommodation',
    state: 'ACTIVE',
    startedAt: '2026-12-01T10:00:00Z',
    endsAt: '2027-01-05T10:00:00Z',
    daysLeft: 3,
    paidAt: null
};
const cohort = {
    month: '2026-12',
    ended: 0,
    rate: null,
    converted: 0,
    partial: false,
    byVertical: []
};

it('requests active trials in the seven-day window and links to the user', async () => {
    vi.mocked(fetchApi).mockImplementation(async ({ path }) => ({
        status: 200,
        data: path.endsWith('/conversion') ? [cohort] : pageResponse([trial]).data
    }));
    mountInsight(Route, '/clientes/pruebas');
    expect(
        await screen.findByRole('button', { name: 'Vencen en 7 días', pressed: true })
    ).toBeVisible();
    expect(fetchApi).toHaveBeenCalledWith(
        expect.objectContaining({
            path: expect.stringMatching(/\/trials\?state=ACTIVE&window=7d&/)
        })
    );
    expect(await screen.findByRole('link', { name: customer.displayName })).toHaveAttribute(
        'href',
        `/clientes/usuarios/${customer.id}`
    );
    expect(screen.getByText('en 3 días')).toBeVisible();
});

it('shows no data for zero denominators and formats known rates', async () => {
    vi.mocked(fetchApi).mockImplementation(async ({ path }) => ({
        status: 200,
        data: path.endsWith('/conversion')
            ? [cohort, { ...cohort, month: '2026-11', ended: 4, converted: 1, rate: 0.25 }]
            : pageResponse([]).data
    }));
    mountInsight(Route, '/clientes/pruebas');
    expect(
        within(await screen.findByRole('row', { name: /diciembre/ })).getByText('Sin datos')
    ).toBeVisible();
    expect(
        within(screen.getByRole('row', { name: /noviembre/ })).getByText(/25\s*%/)
    ).toBeVisible();
});

it('keeps list data on paging and distinguishes loading, normal empty, filtered empty, and error', async () => {
    let completeInitial: (value: ReturnType<typeof pageResponse>) => void = () => {};
    const initial = new Promise<ReturnType<typeof pageResponse>>((resolve) => {
        completeInitial = resolve;
    });
    let completePage: (value: ReturnType<typeof pageResponse>) => void = () => {};
    vi.mocked(fetchApi).mockImplementation(({ path }) => {
        if (path.endsWith('/conversion')) return Promise.reject(new Error('Offline'));
        if (path.includes('state=EXPIRED')) return Promise.reject(new Error('Offline'));
        if (path.includes('vertical=')) return Promise.resolve(pageResponse([]));
        if (path.includes('page=2'))
            return new Promise((resolve) => {
                completePage = resolve;
            });
        return initial;
    });
    mountInsight(Route, '/clientes/pruebas');
    expect((await screen.findAllByText(/Cargando/)).length).toBeGreaterThan(0);
    completeInitial(pageResponse([trial], 21));
    expect(await screen.findByRole('link', { name: customer.displayName })).toBeVisible();
    expect(await screen.findByRole('button', { name: 'Reintentar' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Siguiente' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Siguiente' })).toBeDisabled());
    expect(screen.getByText(customer.displayName)).toBeVisible();
    await waitFor(() =>
        expect(fetchApi).toHaveBeenCalledWith(
            expect.objectContaining({ path: expect.stringContaining('page=2') })
        )
    );
    completePage(pageResponse([], 0, 2));
    expect(await screen.findByText('Ninguna prueba vence en los próximos 7 días.')).toBeVisible();
    fireEvent.change(screen.getByRole('combobox', { name: 'Vertical' }), {
        target: { value: 'accommodation' }
    });
    expect(await screen.findByRole('button', { name: 'Limpiar filtros' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Limpiar filtros' }));
    expect(await screen.findByRole('link', { name: customer.displayName })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Terminadas' }));
    await waitFor(() =>
        expect(screen.getAllByRole('button', { name: 'Reintentar' })).toHaveLength(2)
    );
});

it('says who has not paid, keeps an unknown payment date unknown and marks deleted accounts', async () => {
    const rows = [
        trial,
        {
            ...trial,
            id: 'be7aa24c-8e7b-4c08-93c9-748b552bd004',
            state: 'CONVERTED',
            daysLeft: null,
            customer: { ...customer, displayName: 'Cuenta vieja', deleted: true }
        }
    ];
    vi.mocked(fetchApi).mockImplementation(async ({ path }) => ({
        status: 200,
        data: path.endsWith('/conversion') ? [cohort] : pageResponse(rows).data
    }));
    mountInsight(Route, '/clientes/pruebas');
    const running = await screen.findByRole('row', { name: new RegExp(customer.displayName) });
    expect(within(running).getByText('No pagó')).toBeVisible();
    const converted = screen.getByRole('row', { name: /Cuenta vieja \(cuenta borrada\)/ });
    expect(within(converted).getByText('Sin datos')).toBeVisible();
});
