/**
 * @file StatsCharts.tsx
 * @description Tiny dependency-free SVG charts of the public stats page
 * (HOS-3217): a line chart for a series and a bar chart for categories. They
 * draw the already-published numbers; no axis ticks, because the exact scale is
 * what rounding hides. Each has a text alternative.
 */

import styles from './PublicStatsDashboard.module.css';

/** A point to draw. */
export interface ChartPoint {
    readonly label: string;
    readonly value: number;
}

const WIDTH = 320;
const HEIGHT = 96;
const PAD = 6;

/**
 * Line chart of a series.
 *
 * @param props.points - Points, oldest first (two or more are needed to draw a line)
 * @param props.title - Accessible name
 * @param props.jumpIndex - Index of a point where the measurement criterion changed
 * @param props.jumpLabel - Legend of the jump marker (below the chart, so it is never clipped)
 */
export function LineChart({
    points,
    title,
    jumpIndex,
    jumpLabel,
    startLabel,
    endLabel,
    maxLabel
}: {
    readonly points: readonly ChartPoint[];
    readonly title: string;
    readonly jumpIndex?: number;
    readonly jumpLabel?: string;
    /** First date of the series, printed under the left end. */
    readonly startLabel: string;
    /** Last date of the series, printed under the right end. */
    readonly endLabel: string;
    /** Highest value of the series: the only scale the chart needs. */
    readonly maxLabel: string;
}) {
    if (points.length < 2) return null;
    const max = Math.max(...points.map((p) => p.value), 1);
    const x = (index: number) => PAD + (index * (WIDTH - PAD * 2)) / (points.length - 1);
    const y = (value: number) => HEIGHT - PAD - (value / max) * (HEIGHT - PAD * 2);
    const path = points
        .map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)} ${y(p.value).toFixed(1)}`)
        .join(' ');
    const jumpX = jumpIndex !== undefined && jumpIndex > 0 ? x(jumpIndex) : null;
    return (
        <figure className={styles.figure}>
            <p className={styles.axis}>{maxLabel}</p>
            <svg
                className={styles.chart}
                viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
                role="img"
                aria-label={title}
                data-testid="stats-line-chart"
            >
                <title>{title}</title>
                <path
                    d={path}
                    className={styles.line}
                    fill="none"
                />
                {jumpX !== null && (
                    <line
                        data-testid="stats-jump-marker"
                        x1={jumpX}
                        x2={jumpX}
                        y1={PAD}
                        y2={HEIGHT - PAD}
                        className={styles.marker}
                    />
                )}
            </svg>
            <p className={`${styles.axis} ${styles.axisDates}`}>
                <span>{startLabel}</span>
                <span>{endLabel}</span>
            </p>
            {jumpX !== null && (
                <p className={`${styles.axis} ${styles.legend}`}>
                    <span
                        className={styles.legendSwatch}
                        aria-hidden="true"
                    />
                    {jumpLabel}
                </p>
            )}
        </figure>
    );
}

/** Most month labels that fit under the bars without touching. */
const MAX_BAR_LABELS = 7;

/**
 * Vertical bar chart (seasonality).
 *
 * @param props.points - Bars, in display order
 * @param props.title - Accessible name
 */
export function BarChart({
    points,
    title
}: {
    readonly points: readonly ChartPoint[];
    readonly title: string;
}) {
    if (points.length === 0) return null;
    const max = Math.max(...points.map((p) => p.value), 1);
    const slot = (WIDTH - PAD * 2) / points.length;
    // Labels carry month and year, so past a handful of bars they run into each other.
    const labelStep = Math.ceil(points.length / MAX_BAR_LABELS);
    return (
        <svg
            className={styles.chart}
            viewBox={`0 0 ${WIDTH} ${HEIGHT + 14}`}
            role="img"
            aria-label={title}
            data-testid="stats-bar-chart"
        >
            <title>{title}</title>
            {points.map((p, i) => {
                const h = (p.value / max) * (HEIGHT - PAD * 2);
                return (
                    <g key={p.label}>
                        <rect
                            x={PAD + i * slot + slot * 0.12}
                            y={HEIGHT - PAD - h}
                            width={slot * 0.76}
                            height={h}
                            className={styles.bar}
                        />
                        {i % labelStep === 0 && (
                            <text
                                x={PAD + i * slot + slot / 2}
                                y={HEIGHT + 10}
                                textAnchor="middle"
                                className={styles.barLabel}
                            >
                                {p.label}
                            </text>
                        )}
                    </g>
                );
            })}
        </svg>
    );
}
