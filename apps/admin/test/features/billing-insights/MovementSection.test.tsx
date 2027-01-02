import { InsightsMovementSchema } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { MovementSection } from '@/features/billing-insights/components/MovementSection';
import { fetchApi } from '@/lib/api/client';

vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));

const month = '2026-12';
const statuses = {
    signups: 1,
    reactivations: 2,
    suspended: 3,
    paused: 4,
    cancelScheduled: 5,
    cancelled: 6,
    cancelledWhileStopped: 7
};
const response = InsightsMovementSchema.parse({
    month,
    partial: true,
    complete: true,
    counts: {
        principals: {
            ...statuses,
            planChanges: { upgrades: 8, downgrades: 9, cycleChanges: 10, migrations: 11 }
        },
        addons: { ...statuses, signups: 0 }
    }
});

function mount() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
        <QueryClientProvider client={client}>
            <MovementSection month={month} />
        </QueryClientProvider>
    );
}

it('shows each recorded count, including both cancellation types, and the partial-month label', async () => {
    vi.mocked(fetchApi).mockResolvedValue({ data: response, status: 200 });
    mount();
    expect(await screen.findByText('Mes en curso: hasta ahora')).toBeVisible();
    const expected = [
        ['Altas', '1', '0'],
        ['Reactivaciones', '2', '2'],
        ['Suspensiones', '3', '3'],
        ['Pausas', '4', '4'],
        ['Bajas programadas', '5', '5'],
        ['Bajas', '6', '6'],
        ['Cancelaron estando suspendidos o en pausa', '7', '7'],
        ['Cambio de plan: mejora', '8', 'No aplica'],
        ['Cambio de plan: rebaja', '9', 'No aplica'],
        ['Cambio de plan: ciclo', '10', 'No aplica'],
        ['Cambio de plan: migración', '11', 'No aplica']
    ];
    for (const [label, principal, addon] of expected) {
        const row = screen.getByRole('row', { name: `${label} ${principal} ${addon}` });
        expect(
            within(row)
                .getAllByRole('cell')
                .map((cell) => cell.textContent)
        ).toEqual([principal, addon]);
    }
    expect(fetchApi).toHaveBeenCalledWith(
        expect.objectContaining({
            path: `/api/v1/admin/billing-insights/movement?month=${month}`,
            schema: InsightsMovementSchema
        })
    );
});

it.each([
    ['BEFORE_LIVE_CAPTURE', /antes del inicio/],
    ['BEYOND_RETENTION', /conservación/],
    ['FAILED_FACTS', /procesar algunos/],
    ['INVALID_EVENTS', /interpretar/],
    ['PENDING_FACTS', /Se está actualizando/]
])('does not fabricate zero counts for %s', async (reason, message) => {
    vi.mocked(fetchApi)
        .mockResolvedValueOnce({
            data: InsightsMovementSchema.parse({
                month,
                partial: false,
                complete: false,
                counts: null,
                reason
            }),
            status: 200
        })
        .mockResolvedValue({ data: response, status: 200 });
    mount();
    expect(await screen.findByText('Sin datos de este mes')).toBeVisible();
    expect(screen.getByText(message)).toBeVisible();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.queryByText('0')).not.toBeInTheDocument();
    if (reason === 'PENDING_FACTS') {
        fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
        expect(await screen.findByRole('table')).toBeVisible();
    }
});
