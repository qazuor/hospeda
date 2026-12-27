/**
 * @file ListingViewsDailyChart.client.tsx
 * @description Daily view-count line chart for ONE owner vertical (HOS-1193).
 *
 * Renders the gap-filled daily series `listingAnalyticsApi.getViewsDailySeries`
 * returns — one aggregated series per vertical across all of the owner's
 * listings of that vertical, never one per listing. The parent widget owns the
 * 7d/30d toggle and hands the window down: this island builds no selector of
 * its own and refetches whenever the window changes, cancelling the stale
 * response with a `cancelled` flag.
 *
 * **Gate.** A `403 ENTITLEMENT_REQUIRED` renders nothing at all: the parent
 * already shows the locked sentence for that vertical, so a second notice
 * would only repeat it. Any other failure is an inline `role="alert"`.
 *
 * **Empty.** A series with no points, or whose every point is `total === 0`,
 * renders the empty notice instead of a flat line at zero.
 *
 * Hydration: rendered by `ListingViewsWidget` inside its "Vistas" section, so
 * it inherits that island's `client:visible`.
 */

import type { JSX } from 'react';
import { useEffect, useMemo, useState } from 'react';
import {
    CartesianGrid,
    Line,
    LineChart,
    ResponsiveContainer,
    Tooltip,
    XAxis,
    YAxis
} from 'recharts';
import { Skeleton } from '@/components/account/ui';
import { listingAnalyticsApi } from '@/lib/api/endpoints-protected';
import { buildLinearAxis } from '@/lib/chart-axis';
import { formatDayMonth } from '@/lib/format-utils';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import type { VenueOrExperience } from '@/lib/listing/owner-listings';
import styles from './ListingViewsDailyChart.module.css';

/** Props of {@link ListingViewsDailyChart} (RO-RO). */
export interface ListingViewsDailyChartProps {
    /** Locale for every visible string. */
    readonly locale: SupportedLocale;
    /** Owner vertical whose aggregated daily series is plotted. */
    readonly vertical: VenueOrExperience;
    /** Rolling window, kept in sync with the parent's 7d/30d toggle. */
    readonly window: '7d' | '30d';
}

/** One point of the gap-filled daily series as the API returns it. */
interface DailyPoint {
    readonly date: string;
    readonly total: number;
}

/**
 * `hidden` is the `403 ENTITLEMENT_REQUIRED` case — the parent renders the
 * locked sentence, so this island drops out entirely.
 */
type ChartState =
    | { readonly status: 'loading' }
    | { readonly status: 'ready'; readonly items: readonly DailyPoint[] }
    | { readonly status: 'error' }
    | { readonly status: 'hidden' };

/** A series is empty when it has no points or every point counts zero views. */
function isSeriesEmpty(points: readonly { readonly total: number }[]): boolean {
    return points.length === 0 || points.every((point) => point.total === 0);
}

/**
 * ListingViewsDailyChart — recharts line chart of one vertical's daily views
 * over the parent's rolling window.
 *
 * @example
 * ```tsx
 * <ListingViewsDailyChart locale={locale} vertical="venue" window={windowParam} />
 * ```
 */
export function ListingViewsDailyChart({
    locale,
    vertical,
    window: windowParam
}: ListingViewsDailyChartProps): JSX.Element | null {
    const { t } = createTranslations(locale);
    const [state, setState] = useState<ChartState>({ status: 'loading' });

    useEffect(() => {
        let cancelled = false;
        setState({ status: 'loading' });

        const load = async (): Promise<ChartState> => {
            try {
                const result = await listingAnalyticsApi.getViewsDailySeries({
                    vertical,
                    window: windowParam
                });
                if (!result.ok) {
                    return result.error.status === 403 &&
                        result.error.code === 'ENTITLEMENT_REQUIRED'
                        ? { status: 'hidden' }
                        : { status: 'error' };
                }
                return { status: 'ready', items: result.data.items };
            } catch {
                return { status: 'error' };
            }
        };

        load().then((next) => {
            if (!cancelled) setState(next);
        });

        return () => {
            cancelled = true;
        };
    }, [vertical, windowParam]);

    /** `DD/MM` label — e.g. "2026-06-15" → "15/06", same as the host widget. */
    const chartData = useMemo(() => {
        if (state.status !== 'ready') return [];
        return state.items.map((point) => ({
            label: formatDayMonth({ isoDay: point.date }),
            total: point.total
        }));
    }, [state]);

    if (state.status === 'hidden') return null;

    const verticalLabel = t(
        `listing.owner.list.badge.${vertical}`,
        vertical === 'venue' ? 'Comer y salir' : 'Experiencia'
    );
    const title = (
        <h3 className={styles.title}>
            {t('listing.owner.list.views.chart.title', 'Vistas por día: {{vertical}}', {
                vertical: verticalLabel
            })}
        </h3>
    );

    if (state.status === 'error') {
        return (
            <div className={styles.chart}>
                {title}
                <p
                    className={styles.error}
                    role="alert"
                    data-testid="listing-views-daily-chart-error"
                >
                    {t(
                        'listing.owner.list.views.chart.error',
                        'No pudimos cargar las vistas diarias. Probá de nuevo más tarde.'
                    )}
                </p>
            </div>
        );
    }

    if (state.status === 'loading') {
        return (
            <div
                className={styles.chart}
                data-testid="listing-views-daily-chart-skeleton"
            >
                {title}
                <Skeleton
                    locale={locale}
                    shape="block"
                    className={styles.skeleton}
                />
            </div>
        );
    }

    if (isSeriesEmpty(chartData)) {
        return (
            <div className={styles.chart}>
                {title}
                <div
                    className={styles.empty}
                    data-testid="listing-views-daily-chart-empty"
                >
                    <p>
                        {t(
                            'listing.owner.list.views.chart.empty',
                            'Todavía no hay vistas en este período.'
                        )}
                    </p>
                </div>
            </div>
        );
    }

    const valueAxis = buildLinearAxis({
        max: Math.max(0, ...chartData.map((point) => point.total))
    });

    return (
        <div className={styles.chart}>
            {title}
            <div
                className={styles.chartContainer}
                data-testid="listing-views-daily-chart"
                role="img"
                aria-label={t(
                    'listing.owner.list.views.chart.ariaLabel',
                    'Tendencia diaria de las vistas de {{vertical}}',
                    {
                        vertical: verticalLabel
                    }
                )}
            >
                <ResponsiveContainer
                    width="100%"
                    height={160}
                >
                    <LineChart
                        data={chartData}
                        margin={{ top: 4, right: 4, left: -20, bottom: 0 }}
                    >
                        <CartesianGrid
                            strokeDasharray="3 3"
                            stroke="var(--core-foreground-a08)"
                        />
                        <XAxis
                            dataKey="label"
                            tick={{ fontSize: 10, fill: 'var(--core-muted-foreground)' }}
                            axisLine={false}
                            tickLine={false}
                            interval="preserveStartEnd"
                        />
                        <YAxis
                            tick={{ fontSize: 10, fill: 'var(--core-muted-foreground)' }}
                            axisLine={false}
                            tickLine={false}
                            allowDecimals={false}
                            domain={valueAxis.domain as [number, number]}
                            ticks={[...valueAxis.ticks]}
                        />
                        <Tooltip
                            contentStyle={{
                                backgroundColor: 'var(--core-card)',
                                border: '1px solid var(--core-foreground-a15)',
                                borderRadius: 'var(--radius-md)',
                                fontSize: 12
                            }}
                        />
                        <Line
                            type="monotone"
                            dataKey="total"
                            stroke="var(--brand-accent)"
                            strokeWidth={2}
                            dot={{ r: 3, fill: 'var(--brand-accent)' }}
                            activeDot={{ r: 5 }}
                        />
                    </LineChart>
                </ResponsiveContainer>
            </div>
        </div>
    );
}
