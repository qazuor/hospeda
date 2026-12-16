import type { SitemapCatalogItem } from '../api/sitemap-catalog';

/** Group public list rows by a filter key used by the corresponding landing. */
export function groupSitemapCollection({
    items,
    keyOf
}: {
    readonly items: readonly SitemapCatalogItem[];
    readonly keyOf: (item: SitemapCatalogItem) => string | null | undefined;
}): ReadonlyMap<string, readonly SitemapCatalogItem[]> {
    const groups = new Map<string, SitemapCatalogItem[]>();
    for (const item of items) {
        const key = keyOf(item);
        if (!key) continue;
        const group = groups.get(key);
        if (group) group.push(item);
        else groups.set(key, [item]);
    }
    return groups;
}
