/**
 * @file VenueEventStatsTable.test.tsx
 * @description Component tests for the per-event statistics table (HOS-2265):
 * sorting + `aria-sort`, window-change refetch, locked upsell, empty state.
 */

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { VenueEventStatsTable } from '@/components/venue/VenueEventStatsTable.client';

const { mockGate } = vi.hoisted(() => ({ mockGate: vi.fn() }));
vi.mock('@/hooks/useListingPlanGate', () => ({
    useListingPlanGate: () => ({ gate: mockGate() })
}));
vi.mock('@/components/listing/engagement/AdvancedStatsUpsell.client', () => ({
    AdvancedStatsUpsell: () => <div data-testid="stats-upsell" />
}));

const LISTING = '550e8400-e29b-41d4-a716-446655440000';
const EVENT_A = '660e8400-e29b-41d4-a716-446655440000';
const EVENT_B = '770e8400-e29b-41d4-a716-446655440000';

function item(id: string, title: string, viewsTotal: number, clicksTotal: number) {
    return {
        eventId: id,
        title,
        recurrence: 'once',
        date: '2026-12-20',
        weekday: null,
        isActive: true,
        isPast: false,
        metrics: {
            views: { total: viewsTotal, unique: viewsTotal },
            ticketClicks: { total: clicksTotal, unique: clicksTotal },
            notifyMe: null,
            guestList: null
        }
    } as const;
}

const fetchStats = vi.fn();

beforeEach(() => {
    vi.clearAllMocks();
    mockGate.mockReturnValue('open');
    fetchStats.mockResolvedValue({
        ok: true,
        data: {
            window: '30d',
            items: [item(EVENT_A, 'Cena show', 12, 3), item(EVENT_B, 'Happy hour', 40, 1)]
        }
    } as never);
});

describe('VenueEventStatsTable', () => {
    it('renders the agenda rows and sorts by a column with aria-sort', async () => {
        const user = userEvent.setup({ delay: null });
        render(
            <VenueEventStatsTable
                listingId={LISTING}
                locale="es"
                unlockingPlanName="Premium"
                fetchStats={fetchStats}
            />
        );

        expect(await screen.findByText('Cena show')).toBeInTheDocument();
        const header = screen.getByRole('button', { name: /Veces que se mostró/ });
        expect(header.closest('th')).toHaveAttribute('aria-sort', 'none');

        await user.click(header);
        expect(header.closest('th')).toHaveAttribute('aria-sort', 'ascending');

        await user.click(header);
        expect(header.closest('th')).toHaveAttribute('aria-sort', 'descending');
    });

    it('refetches when the window changes', async () => {
        const user = userEvent.setup({ delay: null });
        render(
            <VenueEventStatsTable
                listingId={LISTING}
                locale="es"
                unlockingPlanName="Premium"
                fetchStats={fetchStats}
            />
        );

        await screen.findByText('Cena show');
        expect(fetchStats).toHaveBeenCalledWith({ id: LISTING, window: '30d' });

        await user.click(screen.getByRole('button', { name: /90 días/ }));
        expect(fetchStats).toHaveBeenCalledWith({ id: LISTING, window: '90d' });
    });

    it('shows the empty state when the venue has no events', async () => {
        fetchStats.mockResolvedValue({ ok: true, data: { window: '30d', items: [] } } as never);
        render(
            <VenueEventStatsTable
                listingId={LISTING}
                locale="es"
                unlockingPlanName="Premium"
                fetchStats={fetchStats}
            />
        );

        expect(
            await screen.findByText('Todavía no hay datos de tus eventos en este período.')
        ).toBeInTheDocument();
    });

    it('shows the locked upsell when the owner lacks venue_event_stats', () => {
        mockGate.mockReturnValue('plan');
        render(
            <VenueEventStatsTable
                listingId={LISTING}
                locale="es"
                unlockingPlanName="Premium"
                fetchStats={fetchStats}
            />
        );

        expect(screen.getByTestId('venue-event-stats-locked')).toBeInTheDocument();
        expect(screen.getByTestId('stats-upsell')).toBeInTheDocument();
        expect(fetchStats).not.toHaveBeenCalled();
    });
});

describe('VenueEventStatsTable readable cells (P-045)', () => {
    it('formats the date and separates times shown from people', async () => {
        render(
            <VenueEventStatsTable
                listingId={LISTING}
                locale="es"
                fetchStats={fetchStats as never}
            />
        );

        expect(await screen.findAllByText(/20 dic/)).toHaveLength(2);
        expect(screen.queryByText('2026-12-20')).toBeNull();
        expect(screen.getByText(/· 12 personas/)).toBeInTheDocument();
    });
});
