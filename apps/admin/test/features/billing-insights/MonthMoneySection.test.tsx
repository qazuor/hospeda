import { fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fetchApi } from '@/lib/api/client';
import { Route } from '@/routes/_authed/clientes/resumen';
import { mountInsight } from './insight-test-helpers';

vi.unmock('@tanstack/react-router');
vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));
vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children }: { children: React.ReactNode }) => children
}));

const actual = {
    month: '2026-12',
    grossMinor: 6000,
    bySource: { subscriptions: 3000, manual: 2000, oneTimeAddons: 1000 },
    refundsMinor: 7000,
    chargebacksLostMinor: 2000,
    netMinor: -3000,
    payments: 3,
    withoutAmountCount: 2,
    inReview: { knownMinor: 1200, count: 3, withoutAmountCount: 2 },
    undated: { amountMinor: 1500, count: 1 },
    disputedMinor: 4000
};
const forecast = {
    month: '2026-12',
    expectedMinor: 9000,
    collectedSubscriptionsMinor: 3000,
    upcoming: { amountMinor: 4000, unpricedCount: 1 },
    overdue: { amountMinor: 2000, unpricedCount: 2 }
};

beforeEach(() => {
    vi.setSystemTime(new Date('2027-01-01T01:00:00Z'));
    vi.mocked(fetchApi).mockReset();
    vi.mocked(fetchApi).mockImplementation(async ({ path }) => {
        if (!path.includes('/collected?') && !path.endsWith('/expected'))
            return new Promise(() => {});
        return { status: 200, data: path.endsWith('/expected') ? forecast : actual };
    });
});
afterEach(() => vi.useRealTimers());

function card({ label }: { label: string }) {
    return within(screen.getByText(label, { selector: 'dt' }).parentElement as HTMLElement);
}

it('shows gross, refunds, lost disputes, count and negative net without recomputing', async () => {
    mountInsight(Route, '/clientes/resumen');
    await screen.findByText('3 cobros');
    expect(card({ label: 'Ya cobrado' }).getByText(/60,00/)).toBeVisible();
    expect(card({ label: 'Devuelto' }).getByText(/70,00/)).toBeVisible();
    expect(card({ label: 'Contracargos perdidos' }).getByText(/20,00/)).toBeVisible();
    expect(card({ label: 'Neto' }).getByText(/-\$\s*30,00/)).toBeVisible();
});

it('splits gross across its three sources', async () => {
    mountInsight(Route, '/clientes/resumen');
    await screen.findByText('Complementos de una vez');
    expect(card({ label: 'Suscripciones' }).getByText(/30,00/)).toBeVisible();
    expect(card({ label: 'Cuotas manuales' }).getByText(/20,00/)).toBeVisible();
    expect(card({ label: 'Complementos de una vez' }).getByText(/10,00/)).toBeVisible();
});

it('uses the Argentine month, keeps unpriced counts out of amounts, and links overdue', async () => {
    mountInsight(Route, '/clientes/resumen');
    expect(await screen.findByLabelText('Mes')).toHaveValue('2026-12');
    expect(await screen.findByText('1 más sin precio conocido')).toBeVisible();
    expect(screen.getByText('2 más sin precio conocido')).toBeVisible();
    expect(card({ label: 'Esperado' }).getByText(/90,00/)).toBeVisible();
    expect(screen.getByRole('link', { name: 'Atrasado' })).toHaveAttribute(
        'href',
        '/clientes/pagos-manuales?tab=unpaid&state=overdue'
    );
});

it('selects a past month through the URL and does not request expected for that month', async () => {
    const history = mountInsight(Route, '/clientes/resumen?month=2026-11');
    await screen.findByText('Ya cobrado');
    expect(fetchApi).not.toHaveBeenCalledWith(
        expect.objectContaining({ path: expect.stringContaining('/expected') })
    );
    expect(screen.queryByText('Esperado')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Mes'), { target: { value: '2026-10' } });
    await vi.waitFor(() => expect(history.location.search).toBe('?month=2026-10'));
    await vi.waitFor(() =>
        expect(fetchApi).toHaveBeenCalledWith(
            expect.objectContaining({ path: expect.stringContaining('/collected?month=2026-10') })
        )
    );
});

it('keeps actuals visible on expectation failure and retries only the failed read', async () => {
    let attempts = 0;
    vi.mocked(fetchApi).mockImplementation(async ({ path }) => {
        if (!path.includes('/collected?') && !path.endsWith('/expected'))
            return new Promise(() => {});
        if (path.endsWith('/expected') && attempts++ === 0) throw new Error('Offline');
        return { status: 200, data: path.endsWith('/expected') ? forecast : actual };
    });
    mountInsight(Route, '/clientes/resumen');
    const retry = await screen.findByRole('button', { name: 'Reintentar' });
    expect(card({ label: 'Esperado' }).getByText('Sin datos')).toBeVisible();
    expect(await screen.findByText('3 cobros')).toBeVisible();
    fireEvent.click(retry);
    expect(await screen.findByText('1 más sin precio conocido')).toBeVisible();
    expect(
        vi.mocked(fetchApi).mock.calls.filter(([call]) => call.path.includes('/collected'))
    ).toHaveLength(1);
});

it('warns about undated cash and amounts under review outside the gross', async () => {
    mountInsight(Route, '/clientes/resumen');
    expect(
        await screen.findByText(/15,00 acreditados sin fecha confiable, no están en ningún mes/)
    ).toBeVisible();
    expect(
        screen.getByRole('link', { name: /En revisión:.*12,00 · 2 transferencias sin monto/ })
    ).toHaveAttribute('href', '/clientes/cobros?inReview=true');
    expect(screen.getByText('2 cuotas sin monto')).toBeVisible();
    expect(screen.getByText(/En disputa:.*40,00/)).toBeVisible();
    expect(card({ label: 'Ya cobrado' }).getByText(/60,00/)).toBeVisible();
});
