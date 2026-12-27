/**
 * @file MarketComparisonWidget.client.tsx
 * @description React island showing market comparison data in a table format
 * with rating and price badges vs destination average.
 *
 * @example
 * ```astro
 * <MarketComparisonWidget client:load locale={locale} data={marketData} isLoading={false} error={null} />
 * ```
 */

import type { JSX } from 'react';
import type { MarketComparisonData } from '@/lib/api/types';
import { formatPrice as formatMoney } from '@/lib/format-utils';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { formatRating } from '@/lib/rating-format';
import styles from './MarketComparisonWidget.module.css';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface MarketComparisonWidgetProps {
    readonly locale: SupportedLocale;
    readonly data: MarketComparisonData | undefined;
    readonly isLoading: boolean;
    readonly error: string | null;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

/**
 * MarketComparisonWidget — table comparing host's accommodations against
 * destination averages for rating, reviews, and price.
 *
 * @example
 * ```astro
 * <MarketComparisonWidget client:load locale={locale} data={data} isLoading={false} error={null} />
 * ```
 */
export function MarketComparisonWidget({
    locale,
    data,
    isLoading,
    error
}: MarketComparisonWidgetProps): JSX.Element {
    const { t } = createTranslations(locale);

    // ── Loading skeleton ────────────────────────────────────────────────
    if (isLoading) {
        return (
            <div className={styles.widget}>
                <div className={styles.header}>
                    <h3 className={styles.title}>
                        {t(
                            'host.dashboard.analytics.marketComparison.title',
                            'Comparación de mercado'
                        )}
                    </h3>
                </div>
                <div
                    className={styles.skeleton}
                    data-testid="market-comparison-skeleton"
                    aria-hidden="true"
                />
            </div>
        );
    }

    // ── Error state ─────────────────────────────────────────────────────
    if (error) {
        return (
            <div className={styles.widget}>
                <div className={styles.header}>
                    <h3 className={styles.title}>
                        {t(
                            'host.dashboard.analytics.marketComparison.title',
                            'Comparación de mercado'
                        )}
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
    if (!data || data.items.length === 0) {
        return (
            <div className={styles.widget}>
                <div className={styles.header}>
                    <h3 className={styles.title}>
                        {t(
                            'host.dashboard.analytics.marketComparison.title',
                            'Comparación de mercado'
                        )}
                    </h3>
                </div>
                <div className={styles.empty}>
                    <p>
                        {t(
                            'host.dashboard.analytics.marketComparison.empty',
                            'Sin datos de comparación aún'
                        )}
                    </p>
                </div>
            </div>
        );
    }

    const formatScore = (rating: number | null): string =>
        rating == null ? 'N/A' : formatRating({ value: rating, locale });

    // The destination average is a fractional AVG(); the shared formatter rounds
    // to whole pesos so it never renders `$59.333,333` (HOS-2427).
    const formatPrice = (price: number | null): string =>
        price == null ? 'N/A' : formatMoney({ amount: price, locale });

    const getComparisonClass = (
        value: number | null,
        avg: number | null,
        higherIsBetter: boolean
    ): string => {
        if (value == null || avg == null) return '';
        if (higherIsBetter) {
            return value >= avg ? styles.badgePositive : styles.badgeNegative;
        }
        return value <= avg ? styles.badgePositive : styles.badgeNegative;
    };

    // One source for the column names: the desktop `<th>` and, on narrow
    // widths where each row becomes a card, the per-cell label.
    const header = {
        accommodation: t(
            'host.dashboard.analytics.marketComparison.headers.accommodation',
            'Alojamiento'
        ),
        yourRating: t('host.dashboard.analytics.marketComparison.headers.yourRating', 'Tu rating'),
        avgRating: t(
            'host.dashboard.analytics.marketComparison.headers.avgRating',
            'Prom. destino'
        ),
        yourPrice: t('host.dashboard.analytics.marketComparison.headers.yourPrice', 'Tu precio'),
        avgPrice: t('host.dashboard.analytics.marketComparison.headers.avgPrice', 'Prom. precio')
    };

    return (
        <div className={styles.widget}>
            <div className={styles.header}>
                <h3 className={styles.title}>
                    {t('host.dashboard.analytics.marketComparison.title', 'Comparación de mercado')}
                </h3>
            </div>
            <div className={styles.tableWrapper}>
                <table className={styles.table}>
                    <thead>
                        <tr>
                            <th className={styles.th}>{header.accommodation}</th>
                            <th className={styles.th}>{header.yourRating}</th>
                            <th className={styles.th}>{header.avgRating}</th>
                            <th className={styles.th}>{header.yourPrice}</th>
                            <th className={styles.th}>{header.avgPrice}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {data.items.map((item) => (
                            <tr
                                key={item.accommodationId}
                                className={styles.row}
                            >
                                <td className={styles.td}>
                                    <span className={styles.accommodationName}>
                                        {item.accommodationName}
                                    </span>
                                    <span className={styles.accommodationType}>
                                        {t(
                                            `accommodations.types.${item.accommodationType.toLowerCase()}`,
                                            item.accommodationType
                                        )}
                                    </span>
                                </td>
                                <td
                                    className={styles.td}
                                    data-label={header.yourRating}
                                >
                                    <span
                                        className={`${styles.badge} ${getComparisonClass(
                                            item.yourRating,
                                            item.destinationAvgRating,
                                            true
                                        )}`}
                                    >
                                        {formatScore(item.yourRating)}
                                    </span>
                                </td>
                                <td
                                    className={styles.td}
                                    data-label={header.avgRating}
                                >
                                    <span className={styles.badge}>
                                        {formatScore(item.destinationAvgRating)}
                                    </span>
                                </td>
                                <td
                                    className={styles.td}
                                    data-label={header.yourPrice}
                                >
                                    <span
                                        className={`${styles.badge} ${getComparisonClass(
                                            item.yourPrice,
                                            item.destinationAvgPrice,
                                            false
                                        )}`}
                                    >
                                        {formatPrice(item.yourPrice)}
                                    </span>
                                </td>
                                <td
                                    className={styles.td}
                                    data-label={header.avgPrice}
                                >
                                    <span className={styles.badge}>
                                        {formatPrice(item.destinationAvgPrice)}
                                    </span>
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </div>
    );
}
