/**
 * @file StatsScopeView.tsx
 * @description The cards of ONE scope of the public stats page (HOS-3217):
 * plain-language titles, the published (already rounded) numbers, share bars and
 * charts. A metric the owner hides has no key in the response, so no card.
 */

import type { PublicStatsDetailMetricKey } from '@repo/schemas';
import styles from './PublicStatsDashboard.module.css';
import {
    countryName,
    formatStatMonth,
    formatStatValue,
    regionName,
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

/** `COUNTRY_HOUSE` becomes `Country house`: the fallback label of a category. */
function humanize(key: string): string {
    const text = key.replace(/_/g, ' ').toLowerCase();
    return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Label of a category row. For the `all` scope the key is a vertical
 * (`accommodation`); within one vertical it is the listing type enum (`CABIN`).
 */
function categoryLabel({
    key,
    copy,
    vertical
}: {
    readonly key: string;
    readonly copy: PublicStatsCopy;
    readonly vertical: string | undefined;
}): string {
    const verticalName = copy.verticals[key];
    if (verticalName !== undefined && key !== 'all') return verticalName;
    const typeName = vertical === undefined ? undefined : copy.typeNames?.[vertical]?.[key];
    return typeName ?? humanize(key);
}

function rowLabel({
    metric,
    key,
    copy,
    locale,
    vertical
}: {
    readonly metric: StatsCardKey;
    readonly key: string;
    readonly copy: PublicStatsCopy;
    readonly locale: StatsLocale;
    readonly vertical: string | undefined;
}): string {
    switch (metric) {
        case 'countries':
            return countryName({ code: key, locale });
        case 'regions':
            return regionName({ key, locale });
        case 'devices':
            return copy.deviceNames[key.toLowerCase()] ?? humanize(key);
        case 'channels':
            return copy.channelNames[key] ?? humanize(key);
        case 'contactClicks':
            return copy.contactNames[key] ?? humanize(key);
        case 'topCategories':
        case 'publishedListingsByType':
            return categoryLabel({ key, copy, vertical });
        default:
            return key;
    }
}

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
                                {rowLabel({ metric, key: row.key, copy, locale, vertical })}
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
