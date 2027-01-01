/**
 * @file AnalyticsSection.test.tsx
 * @description Tests for AnalyticsSection — container component that fetches
 * the wired analytics endpoints in parallel and renders the widgets or a
 * locked state.
 *
 * HOS-1637 (AC:B13a:22): the section no longer pre-gates on the old billing's
 * entitlements. The API decides: a 403 on the basic views read renders the
 * locked state; a 403 on the market-comparison read hides the advanced
 * (market + favorites) widgets.
 */

import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Mock recharts BEFORE any imports — it's heavy and causes OOM in CI
vi.mock('recharts', () => ({
    ResponsiveContainer: ({ children }: { readonly children: React.ReactNode }) => children,
    BarChart: () => null,
    Bar: () => null,
    LineChart: () => null,
    Line: () => null,
    XAxis: () => null,
    YAxis: () => null,
    CartesianGrid: () => null,
    Tooltip: () => null,
    Legend: () => null
}));

const { mockIslandMounted, mockIslandUnmounted } = vi.hoisted(() => ({
    mockIslandMounted: vi.fn(),
    mockIslandUnmounted: vi.fn()
}));

// HOS-2119: the traffic island is stubbed; lifecycle spies prove it receives a
// new prop instead of being remounted.
vi.mock('../../../src/components/listing/TrafficStatsCards.client', () => ({
    TrafficStatsCards: (props: { entityType: string; entityId: string; window: string }) => {
        useEffect(() => {
            mockIslandMounted(props.entityId);
            return () => mockIslandUnmounted(props.entityId);
        }, [props.entityId]);
        return (
            <div
                data-testid="traffic-stub"
                data-entity-type={props.entityType}
                data-entity-id={props.entityId}
                data-window={props.window}
            />
        );
    }
}));

// Mock before any imports — vitest hoists vi.mock to top of file
const mockGetResponseRate = vi.fn();
const mockGetInquiryTrend = vi.fn();
const mockGetMarketComparison = vi.fn();
const mockGetViews = vi.fn();
const mockListOwnAccommodations = vi.fn();
const mockGetFavoritesBreakdown = vi.fn();
const mockGetViewsDailySeries = vi.fn();
const mockGetEffectiveSet = vi.fn();

vi.mock('@/lib/api/endpoints-protected', () => ({
    get hostAnalyticsApi() {
        return {
            getResponseRate: mockGetResponseRate,
            getInquiryTrend: mockGetInquiryTrend,
            getMarketComparison: mockGetMarketComparison,
            getViews: mockGetViews,
            listOwnAccommodations: mockListOwnAccommodations,
            getFavoritesBreakdown: mockGetFavoritesBreakdown,
            getViewsDailySeries: mockGetViewsDailySeries
        };
    }
}));
vi.mock('@/lib/entitlements-cache', () => ({ getEntitlementsCached: () => mockGetEffectiveSet() }));

// Import component AFTER mock setup (vitest handles hoisting)
import { AnalyticsSection } from '../../../src/components/host/AnalyticsSection.client';

/** A 403 as the API client reports it. */
const FORBIDDEN = {
    ok: false,
    error: { status: 403, code: 'FORBIDDEN', message: 'Forbidden' }
} as const;

/** Stub all wired endpoints with empty-but-ok payloads. */
function stubWiredEndpoints(): void {
    mockGetResponseRate.mockResolvedValue({
        ok: true,
        data: { responseRatePct: 85, avgResponseTimeMinutes: 12 }
    });
    mockGetInquiryTrend.mockResolvedValue({ ok: true, data: { months: [] } });
    mockGetMarketComparison.mockResolvedValue({ ok: true, data: { comparisons: [] } });
    mockGetViews.mockResolvedValue({
        ok: true,
        data: [{ entityId: 'a1', unique: 2, total: 5 }]
    });
    mockListOwnAccommodations.mockResolvedValue({
        ok: true,
        data: { items: [{ id: 'a1', name: 'Casa Uno' }] }
    });
    mockGetFavoritesBreakdown.mockResolvedValue({
        ok: true,
        data: [{ accommodationId: 'a1', slug: 'casa-uno', bookmarkCount: 7 }]
    });
    mockGetViewsDailySeries.mockResolvedValue({
        ok: true,
        data: {
            window: '30d',
            items: [
                { date: '2026-05-17', total: 3 },
                { date: '2026-05-18', total: 0 }
            ]
        }
    });
}

/** Basic reads granted, advanced reads refused by the API. */
function stubBasicOnly(): void {
    stubWiredEndpoints();
    mockGetMarketComparison.mockResolvedValue(FORBIDDEN);
    mockGetFavoritesBreakdown.mockResolvedValue(FORBIDDEN);
}

afterEach(() => {
    vi.clearAllMocks();
});

describe('TEST:B13a:25 AnalyticsSection effective-set gate', () => {
    beforeEach(() =>
        mockGetEffectiveSet.mockResolvedValue({
            entitlements: { view_basic_stats: 1, view_advanced_stats: 1 },
            limits: {},
            failed: false
        })
    );
    it('locks without basic capability or when the effective-set read fails and makes no stats requests', async () => {
        mockGetEffectiveSet.mockResolvedValue({ entitlements: {}, limits: {}, failed: false });
        render(<AnalyticsSection locale="es" />);
        expect(await screen.findByText(/Estadísticas disponibles/i)).toBeInTheDocument();
        expect(mockGetViews).not.toHaveBeenCalled();
    });
    it('fails closed on a failed effective-set read', async () => {
        mockGetEffectiveSet.mockResolvedValue({ entitlements: {}, limits: {}, failed: true });
        render(<AnalyticsSection locale="es" />);
        expect(await screen.findByText(/Estadísticas disponibles/i)).toBeInTheDocument();
        expect(mockGetViews).not.toHaveBeenCalled();
    });
    it('calls only basic and daily-series endpoints for the basic set', async () => {
        mockGetEffectiveSet.mockResolvedValue({
            entitlements: { view_basic_stats: 1 },
            limits: {},
            failed: false
        });
        stubWiredEndpoints();
        render(<AnalyticsSection locale="es" />);
        await screen.findAllByText(/Consultas respondidas/i);
        expect(mockGetViews).toHaveBeenCalled();
        expect(mockGetViewsDailySeries).toHaveBeenCalled();
        expect(mockGetMarketComparison).not.toHaveBeenCalled();
        expect(mockGetFavoritesBreakdown).not.toHaveBeenCalled();
    });
    it('keeps accommodation analytics basic when advanced stats exist only in VENUE', async () => {
        // This hook read is explicitly the ACCOMMODATION effective set. A
        // venue-only grant cannot be inherited by this vertical.
        mockGetEffectiveSet.mockResolvedValue({
            entitlements: { view_basic_stats: 1 },
            limits: {},
            failed: false
        });
        stubWiredEndpoints();

        render(<AnalyticsSection locale="es" />);

        await screen.findAllByText(/Consultas respondidas/i);
        expect(mockGetViews).toHaveBeenCalled();
        expect(mockGetMarketComparison).not.toHaveBeenCalled();
        expect(mockGetFavoritesBreakdown).not.toHaveBeenCalled();
    });
    it('renders loading skeleton while fetching', () => {
        stubWiredEndpoints();
        mockGetViews.mockReturnValue(new Promise(() => {})); // never resolves

        render(<AnalyticsSection locale="es" />);
        expect(screen.getByTestId('analytics-section-skeleton')).toBeInTheDocument();
    });

    it('renders locked state when the API refuses the basic views read', async () => {
        stubWiredEndpoints();
        mockGetViews.mockResolvedValue(FORBIDDEN);

        render(<AnalyticsSection locale="es" />);
        const lockedTitle = await screen.findByText(/Estadísticas disponibles/i);
        expect(lockedTitle).toBeInTheDocument();
    });

    it('renders the wired widgets when every read is granted', async () => {
        stubWiredEndpoints();

        render(<AnalyticsSection locale="es" />);

        expect((await screen.findAllByText('Casa Uno')).length).toBeGreaterThanOrEqual(1);
        expect(
            (await screen.findAllByText(/Consultas respondidas/i)).length
        ).toBeGreaterThanOrEqual(1);
        expect((await screen.findAllByText(/Consultas/i)).length).toBeGreaterThanOrEqual(1);
        expect(
            (await screen.findAllByText(/Comparación de mercado/i)).length
        ).toBeGreaterThanOrEqual(1);
        expect(await screen.findByText(/Favoritos/i)).toBeInTheDocument();
    });

    it('hides the market and favorites widgets when the API refuses the advanced reads', async () => {
        stubBasicOnly();

        render(<AnalyticsSection locale="es" />);

        // Basic widgets render…
        await screen.findAllByText(/Consultas respondidas/i);
        // …and the advanced widgets do not.
        expect(screen.queryByText(/Comparación de mercado/i)).not.toBeInTheDocument();
        expect(screen.queryByText(/Favoritos/i)).not.toBeInTheDocument();
    });

    it('shows a widget error, not the locked state, when the views read fails for another reason', async () => {
        stubWiredEndpoints();
        mockGetViews.mockResolvedValue({
            ok: false,
            error: { status: 500, code: 'INTERNAL_ERROR', message: 'Error de vistas' }
        });

        render(<AnalyticsSection locale="es" />);

        await screen.findAllByText(/Consultas respondidas/i);
        expect(screen.queryByText(/Estadísticas disponibles/i)).not.toBeInTheDocument();
    });

    it('shows section title when the reads are granted', async () => {
        stubBasicOnly();

        render(<AnalyticsSection locale="es" />);

        const sectionTitle = await screen.findByText(/Estadísticas/i);
        expect(sectionTitle).toBeInTheDocument();
    });

    // ── SPEC-207 Fase A: daily-series fetch ─────────────────────────────

    it('calls getViewsDailySeries once on mount with the default window', async () => {
        stubBasicOnly();

        render(<AnalyticsSection locale="es" />);
        await screen.findAllByText(/Consultas respondidas/i);

        expect(mockGetViewsDailySeries).toHaveBeenCalledOnce();
        expect(mockGetViewsDailySeries).toHaveBeenCalledWith({ window: '30d' });
    });

    it('passes dailySeries data to ViewsWidget (smoke: Views title visible)', async () => {
        stubBasicOnly();

        render(<AnalyticsSection locale="es" />);

        expect(await screen.findByText(/Vistas/i)).toBeInTheDocument();
        expect(mockGetViewsDailySeries).toHaveBeenCalled();
    });
});

describe('HOS-2119 AnalyticsSection traffic block', () => {
    beforeEach(() => {
        mockGetEffectiveSet.mockResolvedValue({
            entitlements: { view_basic_stats: 1, view_advanced_stats: 1 },
            limits: {},
            failed: false
        });
        stubWiredEndpoints();
    });

    /** Stub the owner's accommodations list. */
    function stubAccommodations(items: ReadonlyArray<{ id: string; name: string }>): void {
        mockListOwnAccommodations.mockResolvedValue({ ok: true, data: { items } });
    }

    it('mounts the island for the only property, with no selector', async () => {
        render(<AnalyticsSection locale="es" />);

        const stub = await screen.findByTestId('traffic-stub');
        expect(stub).toHaveAttribute('data-entity-id', 'a1');
        expect(stub).toHaveAttribute('data-entity-type', 'ACCOMMODATION');
        expect(stub).toHaveAttribute('data-window', '30d');
        expect(screen.getAllByTestId('traffic-stub')).toHaveLength(1);
        expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    });

    it('titles the block with an h2 and labels it by that heading', async () => {
        render(<AnalyticsSection locale="es" />);

        const block = await screen.findByTestId('analytics-traffic-block');
        const heading = within(block).getByRole('heading', { level: 2 });
        expect(heading).toHaveTextContent('Tráfico de tus fichas');
        // HOS-2612: the block is a kit Section card, a region named by that heading.
        const region = within(block).getByRole('region');
        expect(region).toHaveAttribute('aria-labelledby', heading.id);
    });

    it('shows a labelled select with every property and the first as default for 2+', async () => {
        stubAccommodations([
            { id: 'a1', name: 'Casa Uno' },
            { id: 'a2', name: 'Casa Dos' }
        ]);

        render(<AnalyticsSection locale="es" />);

        const select = await screen.findByRole('combobox', { name: 'Propiedad' });
        const options = within(select).getAllByRole('option');
        expect(options.map((o) => o.textContent)).toEqual(['Casa Uno', 'Casa Dos']);
        expect(select).toHaveValue('a1');
        expect(screen.getByTestId('traffic-stub')).toHaveAttribute('data-entity-id', 'a1');
        expect(screen.getAllByTestId('traffic-stub')).toHaveLength(1);
    });

    it('updates the island entityId when another property is selected', async () => {
        stubAccommodations([
            { id: 'a1', name: 'Casa Uno' },
            { id: 'a2', name: 'Casa Dos' }
        ]);

        render(<AnalyticsSection locale="es" />);
        const select = await screen.findByRole('combobox', { name: 'Propiedad' });
        fireEvent.change(select, { target: { value: 'a2' } });

        expect(screen.getByTestId('traffic-stub')).toHaveAttribute('data-entity-id', 'a2');
        expect(screen.getAllByTestId('traffic-stub')).toHaveLength(1);
    });

    it('renders no traffic block when the host has no properties', async () => {
        stubAccommodations([]);

        render(<AnalyticsSection locale="es" />);
        await screen.findAllByText(/Consultas respondidas/i);

        expect(screen.queryByTestId('analytics-traffic-block')).not.toBeInTheDocument();
        expect(screen.queryByTestId('traffic-stub')).not.toBeInTheDocument();
    });

    it('passes the toggled window to the island WITHOUT remounting it', async () => {
        render(<AnalyticsSection locale="es" />);
        const stub = await screen.findByTestId('traffic-stub');
        // `findBy*` resolves on the commit; the island's mount effect is passive
        // and flushes later. Flush it deterministically (HOS-2411).
        await act(async () => undefined);
        expect(stub).toHaveAttribute('data-window', '30d');
        expect(mockIslandMounted).toHaveBeenCalledTimes(1);

        // `fireEvent` is act-wrapped: the window state commits before it returns.
        fireEvent.click(screen.getByRole('button', { name: '7d' }));
        expect(screen.getByTestId('traffic-stub')).toHaveAttribute('data-window', '7d');

        // Let the window-change re-fetch settle and re-render the section, so the
        // no-remount assertions cover the state update it triggers.
        await act(async () => undefined);
        expect(mockGetViews).toHaveBeenLastCalledWith({ window: '7d' });
        expect(screen.getByTestId('traffic-stub')).toBe(stub);
        expect(stub).toHaveAttribute('data-window', '7d');
        expect(mockIslandMounted).toHaveBeenCalledTimes(1);
        expect(mockIslandUnmounted).not.toHaveBeenCalled();
    });

    it('keeps the existing views cards and renders the traffic block after them', async () => {
        render(<AnalyticsSection locale="es" />);

        await screen.findAllByText(/Consultas respondidas/i);
        expect((await screen.findAllByText('Casa Uno')).length).toBeGreaterThanOrEqual(1);
        expect(await screen.findByText(/Favoritos/i)).toBeInTheDocument();
        const block = await screen.findByTestId('analytics-traffic-block');
        const views = screen.getByRole('button', { name: '7d' });
        expect(
            views.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();
    });
});
