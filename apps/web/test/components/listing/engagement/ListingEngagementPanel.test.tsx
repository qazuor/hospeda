/**
 * @file ListingEngagementPanel.test.tsx
 * @description HOS-2187: the owner panel with contact attempts and favorites.
 *
 * Pins: the right route per vertical, the venue keeps its own channel block (only
 * favorites are added there), the locked notice for a plan without advanced stats
 * (no numbers, a link to plans), an unmeasured day is "sin medir" and never `0`,
 * the snapshot and the period activity are two different numbers, and an empty
 * listing array renders nothing and calls nothing.
 */

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    ListingEngagementPanel,
    type ListingEngagementPanelProps
} from '../../../../src/components/listing/engagement/ListingEngagementPanel.client';

const { mockGetEngagementStats, mockGetVenueStats, mockOffers } = vi.hoisted(() => ({
    mockGetEngagementStats: vi.fn(),
    mockGetVenueStats: vi.fn(),
    mockOffers: vi.fn()
}));

vi.mock('../../../../src/lib/api/endpoints-protected-addons', () => ({
    billingAddonApi: { offers: mockOffers }
}));

vi.mock('../../../../src/lib/api/endpoints-protected', () => ({
    listingAnalyticsApi: {
        getEngagementStats: mockGetEngagementStats,
        getVenueStats: mockGetVenueStats
    }
}));
vi.mock('../../../../src/lib/i18n', () => ({
    createT: () => (key: string) => key,
    createTranslations: () => ({
        t: (key: string, fallback?: string, params?: Record<string, unknown>) =>
            Object.entries(params ?? {}).reduce(
                (value, [name, item]) => value.replace(`{{${name}}}`, String(item)),
                fallback ?? key
            ),
        tPlural: (_key: string, count: number) => `${count}`
    })
}));
vi.mock('../../../../src/components/listing/engagement/ListingEngagementPanel.module.css', () => ({
    default: new Proxy({} as Record<string, string>, { get: (_target, key) => String(key) })
}));

const LISTINGS = [
    { id: 'listing-1', name: 'Cabañas del Río' },
    { id: 'listing-2', name: 'Casa del Sol' }
] as const;

const ENGAGEMENT = {
    window: '7d' as const,
    clicks: {
        measuredSince: '2026-12-02T12:00:00.000Z',
        total: 5,
        byKind: {
            PHONE_CLICK: { unique: 2, total: 3 },
            WEBSITE_CLICK: { unique: 1, total: 1 },
            WHATSAPP_CLICK: { unique: 1, total: 1 }
        },
        daily: [
            { date: '2026-12-01', total: null },
            { date: '2026-12-02', total: 0 },
            { date: '2026-12-03', total: 5 }
        ]
    },
    favorites: {
        measuredSince: '2026-12-02T12:00:00.000Z',
        activeSaves: 3,
        periodSaves: 7,
        daily: []
    }
};

function renderPanel(overrides: Partial<ListingEngagementPanelProps> = {}) {
    return render(
        <ListingEngagementPanel
            locale="es"
            vertical="accommodation"
            listings={LISTINGS}
            pricingPath="planes/anfitriones/precios"
            {...overrides}
        />
    );
}

beforeEach(() => {
    vi.clearAllMocks();
    mockGetEngagementStats.mockResolvedValue({
        ok: true,
        data: { window: '7d', engagement: ENGAGEMENT }
    });
});

describe('ListingEngagementPanel (HOS-2187)', () => {
    it('reads the accommodation route with the selected window and shows the channels', async () => {
        renderPanel();

        await screen.findByText('toques en total');
        expect(mockGetEngagementStats).toHaveBeenCalledWith({
            vertical: 'accommodation',
            id: 'listing-1',
            window: '30d'
        });
        const total = screen.getByText('toques en total').closest('div');
        expect(within(total as HTMLElement).getByText('5')).toBeInTheDocument();
        expect(screen.getByText('Teléfono')).toBeInTheDocument();
        expect(screen.getByText('WhatsApp')).toBeInTheDocument();
        // The accommodation has no map or ticket channel: nothing invents them.
        expect(screen.queryByText('Mapa')).not.toBeInTheDocument();
    });

    it('re-reads with the clicked window and offers the 1d window to accommodations', async () => {
        renderPanel();
        await screen.findByText('toques en total');

        fireEvent.click(screen.getByRole('button', { name: 'Hoy' }));

        await waitFor(() =>
            expect(mockGetEngagementStats).toHaveBeenLastCalledWith({
                vertical: 'accommodation',
                id: 'listing-1',
                window: '1d'
            })
        );
    });

    it('reads the experience route for experiences', async () => {
        renderPanel({ vertical: 'experience', pricingPath: 'planes/experiencias/precios' });

        await screen.findByText('toques en total');
        expect(mockGetEngagementStats).toHaveBeenCalledWith(
            expect.objectContaining({ vertical: 'experience' })
        );
    });

    it('for venues reads the same shared reader, offers 1d and shows the contact block (HOS-2187)', async () => {
        renderPanel({ vertical: 'venue' });

        await screen.findByText('toques en total');
        expect(mockGetEngagementStats).toHaveBeenCalledWith({
            vertical: 'venue',
            id: 'listing-1',
            window: '30d'
        });
        expect(mockGetVenueStats).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: 'Hoy' }));
        await waitFor(() =>
            expect(mockGetEngagementStats).toHaveBeenLastCalledWith({
                vertical: 'venue',
                id: 'listing-1',
                window: '1d'
            })
        );
    });

    it('shows the snapshot and the period activity as two different numbers', async () => {
        renderPanel();

        await screen.findByText('guardados ahora');
        const snapshot = screen.getByText('guardados ahora').closest('div');
        const activity = screen.getByText('personas que lo guardaron en el período').closest('div');
        expect(within(snapshot as HTMLElement).getByText('3')).toBeInTheDocument();
        expect(within(activity as HTMLElement).getByText('7')).toBeInTheDocument();
    });

    it('lists only measured days, as DD/MM, and counts the unmeasured ones in one line', async () => {
        renderPanel();

        const series = await screen.findByTestId('listing-engagement-daily-clicks');
        const rows = within(series).getAllByRole('listitem');
        // The day before counting began is not a row, and never a zero.
        expect(rows).toHaveLength(2);
        expect(within(rows[0] as HTMLElement).getByText('02/12')).toBeInTheDocument();
        expect(within(rows[0] as HTMLElement).getByText('0')).toBeInTheDocument();
        expect(within(rows[1] as HTMLElement).getByText('5')).toBeInTheDocument();
        expect(screen.getByTestId('listing-engagement-daily-clicks-unmeasured')).toHaveTextContent(
            '1'
        );
        // Collapsed by default.
        expect(series.closest('details')).not.toHaveAttribute('open');
    });

    it('says when nothing has been measured yet instead of showing a confident zero', async () => {
        mockGetEngagementStats.mockResolvedValue({
            ok: true,
            data: {
                window: '7d',
                engagement: {
                    ...ENGAGEMENT,
                    clicks: {
                        ...ENGAGEMENT.clicks,
                        measuredSince: null,
                        total: 0,
                        byKind: {},
                        daily: []
                    },
                    favorites: { ...ENGAGEMENT.favorites, measuredSince: null }
                }
            }
        });
        renderPanel();

        const notices = await screen.findAllByText('Todavía no medimos esto.');
        expect(notices).toHaveLength(2);
    });

    it('shows "sin medir" for totals of a window that ends before counting began, never 0', async () => {
        mockGetEngagementStats.mockResolvedValue({
            ok: true,
            data: {
                window: '7d',
                engagement: {
                    ...ENGAGEMENT,
                    clicks: {
                        measuredSince: null,
                        total: null,
                        byKind: { PHONE_CLICK: { unique: null, total: null } },
                        daily: []
                    },
                    favorites: { ...ENGAGEMENT.favorites, measuredSince: null, periodSaves: null }
                }
            }
        });
        renderPanel();

        const total = (await screen.findByText('toques en total')).closest('div');
        expect(within(total as HTMLElement).getByText('sin medir')).toBeInTheDocument();
        expect(screen.getByText(/toques en total: sin medir/)).toBeInTheDocument();
        const phone = screen.getByText('Teléfono').closest('div');
        expect(within(phone as HTMLElement).getByText('sin medir')).toBeInTheDocument();
        const saves = screen.getByText('personas que lo guardaron en el período').closest('div');
        expect(within(saves as HTMLElement).getByText('sin medir')).toBeInTheDocument();
        // Today's snapshot is real data and stays a number.
        const snapshot = screen.getByText('guardados ahora').closest('div');
        expect(within(snapshot as HTMLElement).getByText('3')).toBeInTheDocument();
    });

    it('offers the add-on and the unlocking plan in the locked notice (HOS-2938)', async () => {
        // Arrange
        mockGetEngagementStats.mockResolvedValue({
            ok: false,
            error: {
                status: 403,
                code: 'ENTITLEMENT_REQUIRED',
                details: { entitlementKey: 'view_advanced_stats' }
            }
        });
        mockOffers.mockResolvedValue({
            ok: true,
            data: {
                grantOptions: [],
                items: [
                    {
                        slug: 'advanced-stats-experience',
                        name: 'Estadísticas avanzadas',
                        description: null,
                        chargeKind: 'PERIODICO',
                        price: 800_000,
                        currency: 'ARS',
                        compatibleVerticals: ['experience'],
                        grantedKeys: ['view_advanced_stats']
                    }
                ]
            }
        });

        // Act
        renderPanel({
            vertical: 'experience',
            pricingPath: 'planes/experiencias/precios',
            unlockingPlanName: 'Premium'
        });

        // Assert
        const locked = await screen.findByTestId('listing-engagement-locked');
        expect(await within(locked).findByRole('link', { name: /^Sumar / })).toHaveAttribute(
            'href',
            expect.stringContaining('#addons-experience')
        );
        expect(
            within(locked).getByRole('link', { name: 'account.ui.locked.seePlans' })
        ).toHaveAttribute('href', expect.stringContaining('planes/experiencias/precios'));
    });

    it('shows the locked notice with a plans link for a plan without advanced stats', async () => {
        mockGetEngagementStats.mockResolvedValue({
            ok: false,
            error: {
                status: 403,
                code: 'ENTITLEMENT_REQUIRED',
                details: { entitlementKey: 'view_advanced_stats' }
            }
        });
        renderPanel();

        const locked = await screen.findByTestId('listing-engagement-locked');
        expect(
            within(locked).getByRole('link', { name: 'account.ui.locked.seePlans' })
        ).toHaveAttribute('href', expect.stringContaining('planes/anfitriones/precios'));
        expect(screen.queryByText('toques en total')).not.toBeInTheDocument();
    });

    it('shows an error, not zeros, when the read fails', async () => {
        mockGetEngagementStats.mockResolvedValue({ ok: false, error: { status: 500 } });
        renderPanel();

        expect(await screen.findByRole('alert')).toBeInTheDocument();
        expect(screen.queryByText('toques en total')).not.toBeInTheDocument();
    });

    it('renders nothing and calls nothing without listings', () => {
        const { container } = renderPanel({ listings: [] });

        expect(container.innerHTML).toBe('');
        expect(mockGetEngagementStats).not.toHaveBeenCalled();
    });
});
