import type { ListingPreviewItem } from '@/lib/ai-search/listing-preview';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import styles from './SearchResultsPreview.module.css';

/** State of the compact public result list independently of the AI response. */
export type PreviewState =
    | { readonly kind: 'idle' | 'loading' | 'error' }
    | { readonly kind: 'ready'; readonly items: readonly ListingPreviewItem[] };

/** Renders compact result links and announces list updates without moving focus. */
export function SearchResultsPreview({
    locale,
    href,
    state
}: {
    readonly locale: SupportedLocale;
    readonly href: string | null;
    readonly state: PreviewState;
}) {
    const { t } = createTranslations(locale);
    const items = state.kind === 'ready' ? state.items : [];
    let status = '';
    if (state.kind === 'loading') status = t('aiSearch.preview.loading');
    if (state.kind === 'error') status = t('aiSearch.preview.error');
    if (state.kind === 'ready' && items.length === 0) status = t('aiSearch.preview.empty');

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
                    href={href}
                    className={styles.seeAll}
                    data-testid="ai-search-results-link"
                >
                    {t('aiSearch.preview.seeAll')}
                </a>
            )}
        </>
    );
}
