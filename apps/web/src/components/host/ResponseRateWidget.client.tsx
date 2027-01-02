/**
 * @file ResponseRateWidget.client.tsx
 * @description React island showing response rate as a circular progress
 * indicator with percentage and average response time.
 *
 * @example
 * ```astro
 * <ResponseRateWidget client:load locale={locale} data={responseRateData} isLoading={false} error={null} />
 * ```
 */

import { formatNumber, toBcp47Locale } from '@repo/i18n/web';
import type { JSX } from 'react';
import type { ResponseRateData } from '@/lib/api/types';
import { formatResponseTime } from '@/lib/format-response-time';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import styles from './ResponseRateWidget.module.css';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ResponseRateWidgetProps {
    readonly locale: SupportedLocale;
    readonly data: ResponseRateData | undefined;
    readonly isLoading: boolean;
    readonly error: string | null;
    /** Drop the card box: the widget already sits inside a kit `Section`. */
    readonly embedded?: boolean;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** SVG circle progress radius and circumference for the circular indicator */
const RADIUS = 40;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

/**
 * ResponseRateWidget — KPI card with circular progress + avg response time.
 *
 * @example
 * ```astro
 * <ResponseRateWidget client:load locale={locale} data={data} isLoading={false} error={null} />
 * ```
 */
export function ResponseRateWidget({
    locale,
    data,
    isLoading,
    error,
    embedded = false
}: ResponseRateWidgetProps): JSX.Element {
    const { t } = createTranslations(locale);
    const rootClass = embedded ? styles.embedded : styles.widget;

    // ── Loading skeleton ────────────────────────────────────────────────
    if (isLoading) {
        return (
            <div className={rootClass}>
                <div className={styles.header}>
                    <h3 className={styles.title}>
                        {t('host.dashboard.analytics.responseRate.title', 'Consultas respondidas')}
                    </h3>
                </div>
                <div
                    className={styles.skeleton}
                    data-testid="response-rate-skeleton"
                    aria-hidden="true"
                />
            </div>
        );
    }

    // ── Error state ─────────────────────────────────────────────────────
    if (error) {
        return (
            <div className={rootClass}>
                <div className={styles.header}>
                    <h3 className={styles.title}>
                        {t('host.dashboard.analytics.responseRate.title', 'Consultas respondidas')}
                    </h3>
                </div>
                <div
                    className={styles.error}
                    role="alert"
                >
                    <p className={styles.errorText}>{error}</p>
                </div>
            </div>
        );
    }

    // ── Empty state ─────────────────────────────────────────────────────
    // HOS-2612: 0% with no reply time is «nothing replied or nothing received»
    // (the API answers 0 when there are no conversations), not a measured rate.
    // Say there is no data instead of drawing an empty ring beside «N/A».
    if (!data || (data.responseRatePct === 0 && data.avgResponseTimeMinutes == null)) {
        return (
            <div className={rootClass}>
                <div className={styles.header}>
                    <h3 className={styles.title}>
                        {t('host.dashboard.analytics.responseRate.title', 'Consultas respondidas')}
                    </h3>
                </div>
                <div className={styles.empty}>
                    <p>
                        {t(
                            'host.dashboard.analytics.responseRate.empty',
                            'Sin datos de respuesta aún'
                        )}
                    </p>
                </div>
            </div>
        );
    }

    // ── Circular progress ───────────────────────────────────────────────
    const pct = Math.min(100, Math.max(0, data.responseRatePct));
    const formattedPct = formatNumber({
        value: pct / 100,
        locale: toBcp47Locale(locale),
        options: { style: 'percent', maximumFractionDigits: 1 }
    });
    const offset = CIRCUMFERENCE - (pct / 100) * CIRCUMFERENCE;
    const avgTime =
        data.avgResponseTimeMinutes == null
            ? t('host.dashboard.analytics.responseRate.notAvailable', 'Sin datos')
            : formatResponseTime({ minutes: data.avgResponseTimeMinutes, locale });

    return (
        <div className={rootClass}>
            <div className={styles.header}>
                <h3 className={styles.title}>
                    {t('host.dashboard.analytics.responseRate.title', 'Consultas respondidas')}
                </h3>
            </div>
            <div className={styles.content}>
                <div className={styles.circleWrapper}>
                    <svg
                        className={styles.circleSvg}
                        viewBox="0 0 100 100"
                        aria-hidden="true"
                    >
                        <circle
                            className={styles.circleTrack}
                            cx="50"
                            cy="50"
                            r={RADIUS}
                        />
                        <circle
                            className={styles.circleFill}
                            cx="50"
                            cy="50"
                            r={RADIUS}
                            strokeDasharray={CIRCUMFERENCE}
                            strokeDashoffset={offset}
                        />
                    </svg>
                    <span className={styles.circleText}>{formattedPct}</span>
                </div>
                <div className={styles.meta}>
                    <span className={styles.avgLabel}>
                        {t(
                            'host.dashboard.analytics.responseRate.avgTime',
                            'Tiempo promedio de respuesta'
                        )}
                    </span>
                    <span className={styles.avgValue}>{avgTime}</span>
                </div>
            </div>
        </div>
    );
}
