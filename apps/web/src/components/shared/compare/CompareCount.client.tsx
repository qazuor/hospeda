/**
 * @file CompareCount.client.tsx
 * @description Live "Comparás N alojamientos" label for the comparison page
 * (HOS-85 follow-up). Reads the client-only compare-store selection so the
 * count always reflects the exact set the matrix renders. Mounted with
 * `client:only="react"` (no SSR output) to avoid a hydration mismatch on the
 * localStorage-backed count — mirrors how {@link ComparisonMatrix} is mounted.
 *
 * @module components/shared/compare/CompareCount
 */

import { useCompareGuard } from '@/hooks/useCompareGuard';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import { MIN_TO_COMPARE } from '@/store/compare-limits';
import { useCompareStore } from '@/store/compare-store';
import {
    type CompareVertical,
    compareKey,
    DEFAULT_COMPARE_VERTICAL
} from '@/store/compare-verticals';
import styles from './CompareCount.module.css';

/** Props for the live comparison-count label. */
export interface CompareCountProps {
    /** Locale for the pluralized label. */
    readonly locale: SupportedLocale;
    /** Vertical whose selection is counted (HOS-3128). Defaults to accommodation. */
    readonly vertical?: CompareVertical;
}

/**
 * Renders the live "Comparás N alojamientos" label, or nothing while the
 * selection is below the comparison minimum.
 *
 * @param props - {@link CompareCountProps}
 * @returns The pluralized count label, or `null` below the comparison minimum.
 */
export function CompareCount({ locale, vertical = DEFAULT_COMPARE_VERTICAL }: CompareCountProps) {
    const { tPlural } = createTranslations(locale);
    const { ids } = useCompareStore(vertical);
    const { canCompare } = useCompareGuard(vertical);
    const count = ids.length;

    // Below the minimum the matrix shows its empty state («No hay alojamientos
    // para comparar»), so a «Comparás 1 alojamiento» label would contradict it.
    // Without the capability (visitor, or a plan without it) nothing is being
    // compared: the matrix shows its gate instead.
    if (!canCompare || count < MIN_TO_COMPARE) {
        return null;
    }

    return (
        <p className={styles.count}>
            {tPlural(compareKey({ vertical, key: 'page.count' }), count)}
        </p>
    );
}
