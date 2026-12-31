import type { AiSearchVertical } from '@repo/schemas';
import type { ListingPreviewItem } from '@/lib/ai-search/listing-preview';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { buildUrl } from '@/lib/urls';
import styles from './SearchResultsPreview.module.css';

/** State of the compact public result list independently of the AI response. */
export type PreviewState =
    | { readonly kind: 'idle' | 'loading' | 'error' }
    | { readonly kind: 'ready'; readonly items: readonly ListingPreviewItem[] };

/** Unfiltered listing of each vertical, and the label of the link to it. */
const CLEAR_ALL = {
    accommodation: {
        path: 'alojamientos',
        fallback: 'Limpiar filtros y ver todos los alojamientos'
    },
    venue: { path: 'comer-y-salir', fallback: 'Limpiar filtros y ver todos los locales' },
    experience: { path: 'experiencias', fallback: 'Limpiar filtros y ver todas las experiencias' }
} as const satisfies Record<AiSearchVertical, { path: string; fallback: string }>;

/** Renders compact result links and announces list updates without moving focus. */
export function SearchResultsPreview({
    locale,
    href,
    state,
    vertical
}: {
    readonly vertical: AiSearchVertical;
    readonly locale: SupportedLocale;
    readonly href: string | null;
    readonly state: PreviewState;
}) {
    const { t } = createTranslations(locale);
    const items = state.kind === 'ready' ? state.items : [];
    let status = '';
    if (state.kind === 'loading') status = t('aiSearch.preview.loading');
    if (state.kind === 'error') status = t('aiSearch.preview.error');
    const isEmpty = state.kind === 'ready' && items.length === 0;
    if (isEmpty) status = t('aiSearch.preview.empty');
    // P-402: with nothing to show, the filtered listing is empty too, so the link drops
    // the filters and says so.
    const clearAll = CLEAR_ALL[vertical];

    return (
        <>
            <p
                className={styles.status}
                role="status"
            >
                {status}
            </p>
            {items.length > 0 && (
                <ol
                    className={styles.list}
                    aria-label={t('aiSearch.preview.label')}
                >
                    {items.map((item) => (
                        <li key={item.href}>
                            <div className={styles.item}>
                                <img
                                    src={item.imageUrl || item.fallbackImageUrl}
                                    alt=""
                                    className={styles.image}
                                    onError={({ currentTarget }) => {
                                        if (
                                            currentTarget.getAttribute('src') !==
                                            item.fallbackImageUrl
                                        ) {
                                            currentTarget.src = item.fallbackImageUrl;
                                        }
                                    }}
                                />
                                <div className={styles.text}>
                                    <a
                                        href={item.href}
                                        className={styles.name}
                                    >
                                        {item.name}
                                    </a>
                                    <span className={styles.detail}>{item.detail}</span>
                                </div>
                            </div>
                        </li>
                    ))}
                </ol>
            )}
            {href && (
                <a
                    href={isEmpty ? buildUrl({ locale, path: clearAll.path }) : href}
                    className={styles.seeAll}
                    data-testid="ai-search-results-link"
                >
                    {isEmpty
                        ? t(`aiSearch.preview.clearAll.${vertical}`, clearAll.fallback)
                        : t('aiSearch.preview.seeAll')}
                </a>
            )}
        </>
    );
}
