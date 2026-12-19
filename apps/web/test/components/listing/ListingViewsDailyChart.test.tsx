/**
 * @file ListingViewsDailyChart.test.tsx
 * @description RTL tests for the daily views chart of one owner vertical
 * (HOS-1193).
 *
 * Verifies:
 *  - The series is fetched for the vertical and window it was handed, on mount
 *    and again whenever the window prop changes.
 *  - A non-empty series renders the line chart with `role="img"` and an
 *    aria-label; an all-zero or point-less series renders the empty notice.
 *  - A failure renders the inline `role="alert"` message.
 *  - A `403 ENTITLEMENT_REQUIRED` renders nothing (the parent owns the locked
 *    sentence).
 *  - A response that settles after the window already changed is discarded.
 */

// Mock recharts BEFORE any imports — it renders SVG which JSDOM can't handle
vi.mock('recharts', () => ({
    ResponsiveContainer: ({ children }: { readonly children: React.ReactNode }) => (
        <div data-testid="recharts-responsive-container">{children}</div>
    ),
    LineChart: ({ children }: { readonly children: React.ReactNode }) => (
        <div data-testid="recharts-line-chart">{children}</div>
    ),
    Line: () => null,
    XAxis: () => null,
    YAxis: () => null,
    CartesianGrid: () => null,
    Tooltip: () => null
}));

import { act, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ListingViewsDailyChart } from '../../../src/components/listing/ListingViewsDailyChart.client';

vi.mock('../../../src/lib/i18n', () => ({
    createT: () => (key: string) => key,
    createTranslations: (_locale: string) => ({
        t: (_key: string, fallback?: string, params?: Record<string, unknown>) =>
            Object.entries(params ?? {}).reduce(
                (text, [name, value]) => text.replaceAll(`{{${name}}}`, String(value)),
                fallback ?? _key
            )
    })
}));

vi.mock('../../../src/components/listing/ListingViewsDailyChart.module.css', () => ({
    default: new Proxy({} as Record<string, string>, { get: (_t, prop) => String(prop) })
}));

const { mockGetViewsDailySeries } = vi.hoisted(() => ({
    mockGetViewsDailySeries: vi.fn()
}));

vi.mock('../../../src/lib/api/endpoints-protected', () => ({
    listingAnalyticsApi: {
        getViewsDailySeries: mockGetViewsDailySeries
    }
}));

const SERIES = {
    window: '30d' as const,
    items: [
        { date: '2026-12-01', total: 3 },
        { date: '2026-12-02', total: 0 },
        { date: '2026-12-03', total: 7 }
    ]
};

const ok = (data: unknown) => ({ ok: true, data });

describe('ListingViewsDailyChart (HOS-1193)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('shows the loading skeleton while the series read is pending', () => {
        mockGetViewsDailySeries.mockReturnValue(new Promise(() => {}));
        const { container } = render(
            <ListingViewsDailyChart
                locale="es"
                vertical="venue"
                window="30d"
            />
        );
        expect(
            container.querySelector('[data-testid="listing-views-daily-chart-skeleton"]')
        ).toBeTruthy();
        expect(container.querySelector('[aria-busy="true"]')).toBeTruthy();
        expect(screen.queryByTestId('listing-views-daily-chart')).toBeNull();
    });

    it('fetches the series for the vertical and window it was given', async () => {
        mockGetViewsDailySeries.mockResolvedValue(ok(SERIES));

        render(
            <ListingViewsDailyChart
                locale="es"
                vertical="venue"
                window="30d"
            />
        );

        await screen.findByTestId('listing-views-daily-chart');
        expect(mockGetViewsDailySeries).toHaveBeenCalledWith({
            vertical: 'venue',
            window: '30d'
        });
    });

    it('renders the chart with role=img, an aria-label and a title naming the vertical', async () => {
        mockGetViewsDailySeries.mockResolvedValue(ok(SERIES));

        render(
            <ListingViewsDailyChart
                locale="es"
                vertical="experience"
                window="7d"
            />
        );

        const chart = await screen.findByTestId('listing-views-daily-chart');
        expect(chart).toHaveAttribute('role', 'img');
        expect(chart.getAttribute('aria-label')).not.toBeNull();
        expect(chart.getAttribute('aria-label')).not.toBe('');
        expect(screen.getByRole('heading', { level: 3 })).toHaveTextContent('Experiencia');
        expect(screen.getByTestId('recharts-line-chart')).toBeInTheDocument();
    });

    it('renders the empty state when the series has no points', async () => {
        mockGetViewsDailySeries.mockResolvedValue(ok({ window: '7d', items: [] }));

        render(
            <ListingViewsDailyChart
                locale="es"
                vertical="venue"
                window="7d"
            />
        );

        expect(await screen.findByTestId('listing-views-daily-chart-empty')).toBeTruthy();
        expect(screen.queryByTestId('listing-views-daily-chart')).toBeNull();
    });

    it('renders the empty state when every point counts zero views', async () => {
        mockGetViewsDailySeries.mockResolvedValue(
            ok({
                window: '30d',
                items: [
                    { date: '2026-12-01', total: 0 },
                    { date: '2026-12-02', total: 0 }
                ]
            })
        );

        render(
            <ListingViewsDailyChart
                locale="es"
                vertical="venue"
                window="30d"
            />
        );

        expect(await screen.findByTestId('listing-views-daily-chart-empty')).toBeTruthy();
        expect(screen.queryByTestId('listing-views-daily-chart')).toBeNull();
    });

    it('renders the inline alert on a genuine failure', async () => {
        mockGetViewsDailySeries.mockResolvedValue({
            ok: false,
            error: { status: 500, message: 'boom' }
        });

        render(
            <ListingViewsDailyChart
                locale="es"
                vertical="venue"
                window="30d"
            />
        );

        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent('No pudimos cargar las vistas diarias');
        expect(screen.queryByTestId('listing-views-daily-chart')).toBeNull();
        expect(screen.queryByTestId('listing-views-daily-chart-empty')).toBeNull();
    });

    it('renders nothing at all on 403 ENTITLEMENT_REQUIRED', async () => {
        mockGetViewsDailySeries.mockResolvedValue({
            ok: false,
            error: { status: 403, code: 'ENTITLEMENT_REQUIRED', message: 'x' }
        });

        const { container } = render(
            <ListingViewsDailyChart
                locale="es"
                vertical="venue"
                window="30d"
            />
        );

        await waitFor(() => expect(mockGetViewsDailySeries).toHaveBeenCalledTimes(1));
        await act(async () => undefined);
        expect(container.firstChild).toBeNull();
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('re-fetches with the new window when the prop changes', async () => {
        mockGetViewsDailySeries.mockResolvedValue(ok(SERIES));

        const { rerender } = render(
            <ListingViewsDailyChart
                locale="es"
                vertical="venue"
                window="30d"
            />
        );
        await screen.findByTestId('listing-views-daily-chart');

        rerender(
            <ListingViewsDailyChart
                locale="es"
                vertical="venue"
                window="7d"
            />
        );

        await waitFor(() => expect(mockGetViewsDailySeries).toHaveBeenCalledTimes(2));
        expect(mockGetViewsDailySeries).toHaveBeenLastCalledWith({
            vertical: 'venue',
            window: '7d'
        });
    });

    it('ignores a response that settles after the window already changed', async () => {
        let resolveFirst: (value: unknown) => void = () => undefined;
        let resolveSecond: (value: unknown) => void = () => undefined;
        mockGetViewsDailySeries
            .mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        resolveFirst = resolve;
                    })
            )
            .mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        resolveSecond = resolve;
                    })
            );

        const { rerender } = render(
            <ListingViewsDailyChart
                locale="es"
                vertical="venue"
                window="30d"
            />
        );
        expect(screen.getByTestId('listing-views-daily-chart-skeleton')).toBeTruthy();

        rerender(
            <ListingViewsDailyChart
                locale="es"
                vertical="venue"
                window="7d"
            />
        );
        expect(mockGetViewsDailySeries).toHaveBeenCalledTimes(2);

        await act(async () => {
            resolveFirst(ok({ window: '30d', items: [{ date: '2026-12-01', total: 5 }] }));
        });
        expect(screen.queryByTestId('listing-views-daily-chart')).toBeNull();
        expect(screen.getByTestId('listing-views-daily-chart-skeleton')).toBeTruthy();

        await act(async () => {
            resolveSecond(ok({ window: '7d', items: [{ date: '2026-12-01', total: 9 }] }));
        });
        expect(screen.getByTestId('listing-views-daily-chart')).toBeInTheDocument();
    });
});
