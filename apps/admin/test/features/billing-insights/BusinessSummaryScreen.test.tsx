import { InsightsMrrSchema } from '@repo/schemas';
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

const total = { mrrMinor: 4_000_000, subscriptions: 4 };
const fixture = InsightsMrrSchema.parse({
    total: { ...total, annualRunRateMinor: 48_000_000 },
    byKind: {
        principal: total,
        addon: { mrrMinor: 0, subscriptions: 0 },
        agreement: { mrrMinor: 0, subscriptions: 0 }
    },
    byVertical: [{ ...total, vertical: 'accommodation' }],
    byPlan: [
        {
            ...total,
            vertical: 'accommodation',
            planId: 'be7aa24c-8e7b-4c08-93c9-748b552bd001',
            planName: 'Plan de prueba'
        }
    ],
    customers: 4,
    leaving: { mrrMinor: 0, subscriptions: 0, unpricedCount: 0 },
    temporaryPromosMinor: 0,
    free: { courtesy: 0, permanentGrant: 0, customers: 0 },
    unpricedCount: 0,
    withoutFirstCharge: 0,
    generatedAt: '2027-01-01T10:00:00Z'
});

/** Answers only the MRR read; the month's money has its own suite and stays loading. */
function answerMrr(data: typeof fixture) {
    vi.mocked(fetchApi).mockImplementation(({ path }) =>
        path.endsWith('/mrr') ? Promise.resolve({ status: 200, data }) : new Promise(() => {})
    );
}

it('displays the server-normalized MRR and replaces the previous business dashboard', async () => {
    answerMrr(fixture);
    mountInsight(Route, '/clientes/resumen');
    expect(await screen.findByText('Resumen del negocio')).toBeVisible();
    expect(await screen.findByText('4 clientes')).toBeVisible();
    expect(screen.getAllByText(/\$\s*40\.000,00/)[0]).toHaveClass('text-3xl');
    expect(screen.queryByText('Desglose por Estado')).not.toBeInTheDocument();
    expect(fetchApi).toHaveBeenCalledWith(
        expect.objectContaining({ path: '/api/v1/admin/billing-insights/mrr' })
    );
});

it('shows the net total, temporary promo uplift separately, plus breakdowns and definition', async () => {
    answerMrr({
        ...fixture,
        total: { ...fixture.total, mrrMinor: 1_500_000 },
        temporaryPromosMinor: 200_000
    });
    mountInsight(Route, '/clientes/resumen');
    expect(await screen.findByText(/\$\s*15\.000,00/)).toBeVisible();
    expect(
        screen.getByText(/Cuando terminen las promos temporales: \+\$\s*2\.000,00/)
    ).toBeVisible();
    expect(screen.getByRole('row', { name: /Principales/ })).toBeVisible();
    expect(screen.getByRole('row', { name: /Complementos/ })).toBeVisible();
    expect(
        within(screen.getAllByRole('table')[1] as HTMLElement).getByRole('row', {
            name: /Alojamiento/
        })
    ).toBeVisible();
    expect(screen.getByRole('row', { name: /Plan de prueba/ })).toBeVisible();
    expect(screen.getByText(/MRR = lo que pagan por mes/)).toBeVisible();
});

it('shows no data on initial failure and retries without fabricating revenue', async () => {
    let attempts = 0;
    vi.mocked(fetchApi).mockImplementation(async ({ path }) => {
        if (path.endsWith('/mrr') && attempts++ === 0) throw new Error('Offline');
        if (path.endsWith('/mrr')) return { status: 200, data: fixture };
        return new Promise(() => {});
    });
    mountInsight(Route, '/clientes/resumen');
    const retry = await screen.findByRole('button', { name: 'Reintentar' });
    expect(screen.getAllByText('Sin datos')).toHaveLength(2);
    expect(screen.queryByText(/\$\s*0,00/)).not.toBeInTheDocument();
    fireEvent.click(retry);
    expect(await screen.findByText('4 clientes')).toBeVisible();
});
