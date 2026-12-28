/**
 * @file StatsScopeView.tsx
 * @description The cards of ONE scope of the public stats page (HOS-3217):
 * plain-language titles, the published (already rounded) numbers, share bars and
 * charts. A metric the owner hides has no key in the response, so no card.
 */

import { getPublicStatsRowLabel, type PublicStatsDetailMetricKey } from '@repo/schemas';
import styles from './PublicStatsDashboard.module.css';
import {
    formatStatDate,
    formatStatMonth,
    formatStatValue,
    type StatsLocale,
    type TrackingModeNote
} from './public-stats-format';
import { BarChart, type ChartPoint, LineChart } from './StatsCharts';

/** Copy of the page (the `public-stats` namespace of the current locale). */
export interface PublicStatsCopy {
    readonly cards: Readonly<Record<string, { readonly title: string; readonly help: string }>>;
    readonly channelNames: Readonly<Record<string, string>>;
    readonly deviceNames: Readonly<Record<string, string>>;
    readonly contactNames: Readonly<Record<string, string>>;
    readonly ranges: Readonly<Record<string, string>>;
    readonly rangeNotes?: Readonly<Record<string, string>>;
    readonly verticals: Readonly<Record<string, string>>;
    /**
     * Localized listing-type names per vertical, keyed by the UPPERCASE enum value
     * (see `buildStatsTypeNames`). Optional: a missing name degrades to a humanized key.
     */
    readonly typeNames?: Readonly<Record<string, Readonly<Record<string, string>>>>;
    readonly [key: string]: unknown;
}

/** Every card the page can draw: the 13 public metrics and the detailed-mode extras. */
export type StatsCardKey = PublicStatsDetailMetricKey;

/**
 * What a card needs of a metric. Both the published (rounded, `approximate`) and
 * the detailed (exact) metric satisfy it, so one view draws both modes.
 */
export interface StatsCardMetric {
    readonly value?: number;
    readonly approximate?: boolean;
    readonly points?: readonly { readonly t: string; readonly value: number }[];
    readonly rows?: readonly {
        readonly key: string;
        readonly value: number;
        readonly sharePct: number;
        readonly approximate?: boolean;
    }[];
    readonly granularity?: 'day' | 'month';
}

/** The metrics of one scope, in either mode. */
export type StatsScopeMetrics = Readonly<Partial<Record<StatsCardKey, StatsCardMetric>>>;

/** Order the cards are drawn in. */
export const CARD_ORDER: readonly StatsCardKey[] = [
    'visitors',
    'pageviews',
    'inquiries',
    'contactClicks',
    'publishedListings',
    'publishedReviews',
    'channels',
    'devices',
    'countries',
    'regions',
    'topDestinations',
    'topCategories',
    'seasonality',
    // Detailed mode only (HOS-3217 F2): a public response never carries these.
    'visits',
    'bounceRate',
    'pages',
    'browsers',
    'operatingSystems',
    'cities',
    'publishedListingsByType'
];

const RANKED: ReadonlySet<StatsCardKey> = new Set([
    'countries',
    'regions',
    'devices',
    'channels',
    'topDestinations',
    'topCategories',
    'contactClicks',
    'pages',
    'browsers',
    'operatingSystems',
    'cities',
    'publishedListingsByType'
]);

function shareText(copy: PublicStatsCopy, value: number): string {
    return String(copy.share).replace('{{value}}', String(value));
}

function jumpIndexOf({
    points,
    note
}: {
    readonly points: readonly { readonly t: string }[];
    readonly note: TrackingModeNote | null;
}): number | undefined {
    if (!note?.changedInPeriod || note.since === null) return undefined;
    const since = note.since;
    const index = points.findIndex((p) => p.t >= since.slice(0, p.t.length));
    return index > 0 ? index : undefined;
}

function Card({
    metric,
    data,
    copy,
    locale,
    note,
    vertical
}: {
    readonly metric: StatsCardKey;
    readonly data: StatsCardMetric;
    readonly copy: PublicStatsCopy;
    readonly locale: StatsLocale;
    readonly note: TrackingModeNote | null;
    readonly vertical: string | undefined;
}) {
    const card = copy.cards[metric];
    if (!card) return null;
    const points = data.points ?? [];
    const chartPoints: ChartPoint[] = points.map((p) => ({ label: p.t, value: p.value }));
    const isRanked = RANKED.has(metric);
    const dateLabel = (key: string) =>
        data.granularity !== 'month' && key.length > 7
            ? formatStatDate({ date: key, locale })
            : formatStatMonth({ key, locale });
    const maxLabel = String(copy.chartMax).replace(
        '{{value}}',
        formatStatValue({
            value: Math.max(...points.map((p) => p.value), 0),
            approximate: data.approximate,
            locale
        })
    );
    return (
        <article
            className={styles.card}
            data-testid={`stats-card-${metric}`}
        >
            <h3 className={styles.cardTitle}>{card.title}</h3>
            <p className={styles.help}>{card.help}</p>
            {typeof data.value === 'number' && (
                <p
                    className={styles.value}
                    data-testid={`stats-value-${metric}`}
                >
                    {formatStatValue({ value: data.value, approximate: data.approximate, locale })}
                    {metric === 'bounceRate' ? '%' : ''}
                </p>
            )}
            {metric === 'seasonality' ? (
                <BarChart
                    title={card.title}
                    points={points.map((p) => ({
                        label: formatStatMonth({ key: p.t, locale }),
                        value: p.value
                    }))}
                />
            ) : (
                <LineChart
                    title={card.title}
                    points={chartPoints}
                    jumpIndex={jumpIndexOf({ points, note })}
                    jumpLabel={String(copy.trackingMarker)}
                    startLabel={points[0] ? dateLabel(points[0].t) : ''}
                    endLabel={points.length > 0 ? dateLabel(points.at(-1)?.t ?? '') : ''}
                    maxLabel={maxLabel}
                />
            )}
            {isRanked && data.rows && (
                <ul className={styles.rows}>
                    {data.rows.map((row) => (
                        <li
                            key={row.key}
                            className={styles.row}
                        >
                            <span>
                                {getPublicStatsRowLabel({
                                    metric,
                                    key: row.key,
                                    copy,
                                    locale,
                                    vertical
                                })}
                            </span>
                            <span>
                                {formatStatValue({
                                    value: row.value,
                                    approximate: row.approximate,
                                    locale
                                })}
                            </span>
                            <span
                                className={styles.rowShare}
                                title={shareText(copy, row.sharePct)}
                            >
                                <span
                                    className={styles.rowShareFill}
                                    style={{ width: `${row.sharePct}%` }}
                                />
                            </span>
                        </li>
                    ))}
                </ul>
            )}
            {data.granularity === 'month' && (
                <p className={styles.help}>{String(copy.monthlyNote)}</p>
            )}
        </article>
    );
}

/**
 * Cards of one scope, in {@link CARD_ORDER}.
 *
 * @param props.scope - Published metrics of the scope
 * @param props.vertical - Vertical of the scope (`all`, `accommodation`, ...), to name listing types
 * @param props.copy - Page copy
 * @param props.locale - Page locale
 * @param props.note - Tracking-mode note of the period (draws the jump marker)
 * @param props.emptyText - Text when nothing is published for the scope
 */
export function StatsScopeView({
    scope,
    vertical,
    copy,
    locale,
    note,
    emptyText
}: {
    readonly scope: StatsScopeMetrics | undefined;
    readonly vertical?: string;
    readonly copy: PublicStatsCopy;
    readonly locale: StatsLocale;
    readonly note: TrackingModeNote | null;
    readonly emptyText: string;
}) {
    const visible = CARD_ORDER.filter((key) => scope?.[key] !== undefined);
    if (visible.length === 0) {
        return (
            <p
                className={styles.state}
                data-testid="stats-scope-empty"
            >
                {emptyText}
            </p>
        );
    }
    return (
        <div className={styles.grid}>
            {visible.map((key) => {
                const data = scope?.[key];
                return data ? (
                    <Card
                        key={key}
                        metric={key}
                        data={data}
                        copy={copy}
                        locale={locale}
                        note={note}
                        vertical={vertical}
                    />
                ) : null;
            })}
        </div>
    );
}
