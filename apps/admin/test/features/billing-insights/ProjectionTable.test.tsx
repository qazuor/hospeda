import { InsightsProjectionSchema } from '@repo/schemas';
import { fireEvent, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { fetchApi } from '@/lib/api/client';
import { Route } from '@/routes/_authed/clientes/resumen';
import { mountInsight } from './insight-test-helpers';

vi.unmock('@tanstack/react-router');
vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));
vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children }: { children: React.ReactNode }) => children
}));

const projection = InsightsProjectionSchema.parse({
    months: Array.from({ length: 6 }, (_, index) => ({
        month: `2027-0${index + 1}`,
        amountMinor: index < 2 ? 800_000 : 1_000_000,
        charges: 1
    })),
    unpricedCount: 1,
    unscheduledCount: 2
});

it('shows the six server amounts, including exactly two discounted charges', async () => {
    vi.mocked(fetchApi).mockImplementation(({ path }) =>
        path.endsWith('/projection')
            ? Promise.resolve({ status: 200, data: projection })
            : new Promise(() => {})
    );
    mountInsight(Route, '/clientes/resumen?month=2026-12');
    const section = within(await screen.findByRole('region', { name: 'Próximos seis meses' }));
    const rows = within(await section.findByRole('table'))
        .getAllByRole('row')
        .slice(1);
    expect(rows).toHaveLength(6);
    for (const [index, row] of rows.entries()) {
        const cells = within(row).getAllByRole('cell');
        expect(cells[0]).toHaveTextContent(index < 2 ? /8\.000,00/ : /10\.000,00/);
        expect(cells[1]).toHaveTextContent(/^1$/);
    }
    expect(
        section.getByText('Con las suscripciones de hoy; no supone altas ni bajas.')
    ).toBeVisible();
    expect(section.getByText(/1 suscripción sin precio conocido/)).toBeVisible();
    expect(section.getByText(/2 suscripciones sin próximo cobro/)).toBeVisible();
    expect(fetchApi).toHaveBeenCalledWith(
        expect.objectContaining({
            path: '/api/v1/admin/billing-insights/projection',
            schema: InsightsProjectionSchema
        })
    );
});

it('shows Sin datos and retries a failed projection without hiding the month selector', async () => {
    let attempts = 0;
    vi.mocked(fetchApi).mockImplementation(async ({ path }) => {
        if (!path.endsWith('/projection')) return new Promise(() => {});
        if (++attempts === 1) throw new Error('Offline');
        return { status: 200, data: projection };
    });
    mountInsight(Route, '/clientes/resumen');
    const section = within(await screen.findByRole('region', { name: 'Próximos seis meses' }));
    const retry = await section.findByRole('button', { name: 'Reintentar' });
    expect(section.getByText('Sin datos')).toBeVisible();
    expect(section.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Mes')).toBeEnabled();
    fireEvent.click(retry);
    expect(await section.findByRole('table')).toBeVisible();
    expect(attempts).toBe(2);
});
