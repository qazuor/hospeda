import type { AccommodationCardData } from '@/data/types';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { PRICING_PAGE_PATH_BY_AUDIENCE } from '@/lib/pricing-plans';
import { buildUrl } from '@/lib/urls';
import {
    COMPARE_VERTICAL_CONFIG,
    type CompareVertical,
    compareKey,
    DEFAULT_COMPARE_VERTICAL
} from '@/store/compare-verticals';
import styles from './ComparisonMatrix.module.css';
import { comparisonBenefit } from './comparison-benefit';

/** Public fields used by the empty-state suggestion links. */
export type ComparisonSuggestion = Pick<AccommodationCardData, 'id' | 'slug' | 'name'>;

/** Explain comparison and point the visitor to plans or to places to compare. */
export function ComparisonEmpty({
    locale,
    planName,
    planCapacity,
    canCompare,
    isLoading,
    suggestions,
    vertical = DEFAULT_COMPARE_VERTICAL
}: {
    readonly locale: SupportedLocale;
    readonly planName?: string | null;
    readonly planCapacity?: number;
    readonly canCompare: boolean;
    readonly isLoading: boolean;
    readonly suggestions: readonly ComparisonSuggestion[];
    /** Vertical whose empty state is shown (HOS-3128). Defaults to accommodation. */
    readonly vertical?: CompareVertical;
}) {
    const k = (key: string): string => compareKey({ vertical, key });
    const section = COMPARE_VERTICAL_CONFIG[vertical].section;
    const { t, tPlural } = createTranslations(locale);
    const ctaPath = canCompare ? section : PRICING_PAGE_PATH_BY_AUDIENCE.tourist;
    return (
        <div
            className={styles.panel}
            aria-busy={isLoading}
        >
            <h2 className={styles.panelTitle}>
                {t(k('empty.title'), 'No hay alojamientos para comparar')}
            </h2>
            <p className={styles.panelMessage}>
                {comparisonBenefit({ t, tPlural, planName, planCapacity, vertical })}
            </p>
            {canCompare && <p className={styles.panelMessage}>{t(k('empty.message'))}</p>}
            {!isLoading && (
                <a
                    className={styles.panelCta}
                    href={buildUrl({ locale, path: ctaPath })}
                >
                    {canCompare
                        ? t(k('empty.cta'), 'Explorar alojamientos')
                        : t(k('gate.upsellCta'), 'Ver planes')}
                </a>
            )}
            {suggestions.length > 0 && (
                <section>
                    <h3>{t(k('empty.suggestions'))}</h3>
                    <ul className={styles.suggestions}>
                        {suggestions.map(({ id, slug, name }) => (
                            <li key={id}>
                                <a
                                    className={styles.panelCta}
                                    href={buildUrl({
                                        locale,
                                        path: `${section}/${encodeURIComponent(slug)}`
                                    })}
                                >
                                    {name}
                                </a>
                            </li>
                        ))}
                    </ul>
                </section>
            )}
        </div>
    );
}
