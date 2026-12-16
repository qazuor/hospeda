import type { AiListingSearchVertical } from '@repo/schemas';
import { useEffect, useState } from 'react';
import { loadListingPreview } from '@/lib/ai-search/listing-preview';
import type { SupportedLocale } from '@/lib/i18n';
import type { PreviewState } from './SearchResultsPreview';

/** Fetches the preview after hydration and ignores replies superseded by another turn or reset. */
export function useListingPreview({
    href,
    vertical,
    locale
}: {
    readonly href: string | null;
    readonly vertical: AiListingSearchVertical;
    readonly locale: SupportedLocale;
}): PreviewState {
    const [loaded, setLoaded] = useState<{ readonly href: string; readonly state: PreviewState }>();

    useEffect(() => {
        if (href === null) return;
        let cancelled = false;
        setLoaded(undefined);
        async function load({ requestHref }: { readonly requestHref: string }) {
            let state: PreviewState;
            try {
                const result = await loadListingPreview({ href: requestHref, vertical, locale });
                state = result ? { kind: 'ready', items: result.items } : { kind: 'error' };
            } catch {
                state = { kind: 'error' };
            }
            if (!cancelled) setLoaded({ href: requestHref, state });
        }
        void load({ requestHref: href });
        return () => {
            cancelled = true;
        };
    }, [href, vertical, locale]);

    if (href === null) return { kind: 'idle' };
    return loaded?.href === href ? loaded.state : { kind: 'loading' };
}
