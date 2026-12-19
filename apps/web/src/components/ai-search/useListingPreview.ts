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
}

/**
 * Fetches the preview after hydration and ignores replies superseded by another
 * turn or reset. The "see all" href follows the loaded result so it always matches
 * the rows shown (Decision B: on the accommodation type fallback it is the relaxed URL).
 */
export function useListingPreview({
    href,
    vertical,
    locale
}: {
    readonly href: string | null;
    readonly vertical: AiSearchVertical;
    readonly locale: SupportedLocale;
}): UseListingPreviewResult {
    const [loaded, setLoaded] = useState<{
        readonly requestHref: string;
        readonly href: string;
        readonly state: PreviewState;
        readonly typeFallback: readonly string[] | null;
    }>();

    useEffect(() => {
        if (href === null) return;
        let cancelled = false;
        setLoaded(undefined);
        async function load({ requestHref }: { readonly requestHref: string }) {
            let state: PreviewState;
            let effectiveHref = requestHref;
            let typeFallback: readonly string[] | null = null;
            try {
                const result = await loadListingPreview({ href: requestHref, vertical, locale });
                if (result) {
                    state = { kind: 'ready', items: result.items };
                    effectiveHref = result.href;
                    typeFallback = result.typeFallback;
                } else {
                    state = { kind: 'error' };
                }
            } catch {
                state = { kind: 'error' };
            }
            if (!cancelled) {
                setLoaded({ requestHref, href: effectiveHref, state, typeFallback });
            }
        }
        void load({ requestHref: href });
        return () => {
            cancelled = true;
        };
    }, [href, vertical, locale]);

    if (href === null) return { state: { kind: 'idle' }, href: null, typeFallback: null };
    if (loaded?.requestHref === href) {
        return { state: loaded.state, href: loaded.href, typeFallback: loaded.typeFallback };
    }
    return { state: { kind: 'loading' }, href, typeFallback: null };
}
