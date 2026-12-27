import type { AiSearchVertical } from '@repo/schemas';
import { useEffect, useState } from 'react';
import { loadListingPreview } from '@/lib/ai-search/listing-preview';
import type { SupportedLocale } from '@/lib/i18n';
import type { PreviewState } from './SearchResultsPreview';

/** Result of {@link useListingPreview}. */
export interface UseListingPreviewResult {
    /** State for the compact preview component. */
    readonly state: PreviewState;
    /** Effective "see all" href (relaxed on the accommodation type fallback). */
    readonly href: string | null;
    /** Accommodation-only type fallback; `null` otherwise and while loading. */
    readonly typeFallback: readonly string[] | null;
    /** Venue / experience broader retry produced the rows (HOS-4510). */
    readonly broadened: boolean;
}

/**
 * Fetches the preview after hydration and ignores replies superseded by another
 * turn or reset. The "see all" href follows the loaded result so it always matches
 * the rows shown (Decision B: on the accommodation type fallback it is the relaxed URL).
 */
export function useListingPreview({
    href,
    vertical,
    locale,
    broadenedHref = null
}: {
    readonly href: string | null;
    readonly broadenedHref?: string | null;
    readonly vertical: AiSearchVertical;
    readonly locale: SupportedLocale;
}): UseListingPreviewResult {
    const [loaded, setLoaded] = useState<{
        readonly requestHref: string;
        readonly href: string;
        readonly state: PreviewState;
        readonly typeFallback: readonly string[] | null;
        readonly broadened: boolean;
    }>();

    useEffect(() => {
        if (href === null) return;
        let cancelled = false;
        setLoaded(undefined);
        async function load({ requestHref }: { readonly requestHref: string }) {
            let state: PreviewState;
            let effectiveHref = requestHref;
            let typeFallback: readonly string[] | null = null;
            let broadened = false;
            try {
                const result = await loadListingPreview({
                    href: requestHref,
                    vertical,
                    locale,
                    broadenedHref
                });
                if (result) {
                    state = { kind: 'ready', items: result.items };
                    effectiveHref = result.href;
                    typeFallback = result.typeFallback;
                    broadened = result.broadened;
                } else {
                    state = { kind: 'error' };
                }
            } catch {
                state = { kind: 'error' };
            }
            if (!cancelled) {
                setLoaded({ requestHref, href: effectiveHref, state, typeFallback, broadened });
            }
        }
        void load({ requestHref: href });
        return () => {
            cancelled = true;
        };
    }, [href, vertical, locale, broadenedHref]);

    const pending = { typeFallback: null, broadened: false };
    if (href === null) return { state: { kind: 'idle' }, href: null, ...pending };
    if (loaded?.requestHref === href) {
        const { state, href: effective, typeFallback, broadened } = loaded;
        return { state, href: effective, typeFallback, broadened };
    }
    return { state: { kind: 'loading' }, href, ...pending };
}
