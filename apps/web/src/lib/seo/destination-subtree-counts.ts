/**
 * @file destination-subtree-counts.ts
 * @description The accommodation and event counts the catalog surfaces (the
 * sitemap and `llms.txt`) judge a destination by, resolved from the whole
 * public destination catalog they already hold (HOS-3154).
 *
 * A department or a province lists its whole subtree's accommodations and
 * events (`ancestorId`), so its page and its `/alojamientos/` and `/eventos/`
 * listings are indexable when the SUBTREE has content. The catalog surfaces
 * must count the same population, or the sitemap would leave out pages the site
 * indexes. Every other destination keeps its own counts.
 *
 * The subtree is the API's public one (`buildDestinationSubtreeCondition` in
 * `@repo/db`): the catalog holds only public destinations, and a descendant
 * counts only when every destination between it and the ancestor is in the
 * catalog too (a city under a hidden department is not reached).
 *
 * Pure and in memory: one pass over the catalog already read, no request per
 * destination.
 */
import {
    type DestinationCounts,
    type DestinationHierarchyRow,
    listsDestinationSubtree
} from './thin-destination';

/** Strips the trailing separators of a materialised path. */
function trimPath(path: string): string {
    return path.replace(/\/+$/, '');
}

/**
 * Groups, for every department and province in the catalog, the ids of its
 * public subtree: itself plus every descendant reached through catalog rows only.
 *
 * @param params.rows - The whole public destination catalog.
 * @returns Subtree ids keyed by ancestor id. Only department and province ids
 *   are keys.
 */
export function groupPublicSubtreeIds({
    rows
}: {
    readonly rows: readonly DestinationHierarchyRow[];
}): ReadonlyMap<string, readonly string[]> {
    const publicPaths = new Set<string>();
    for (const row of rows) {
        if (row.id && row.path) publicPaths.add(trimPath(row.path));
    }
    const subtrees = new Map<string, readonly string[]>();
    for (const ancestor of rows) {
        if (!ancestor.id || !ancestor.path) continue;
        if (!listsDestinationSubtree({ destinationType: ancestor.destinationType })) continue;
        const root = trimPath(ancestor.path);
        const ids: string[] = [ancestor.id];
        for (const row of rows) {
            if (!row.id || !row.path || row.id === ancestor.id) continue;
            const path = trimPath(row.path);
            if (!path.startsWith(`${root}/`)) continue;
            // Every destination between the ancestor and the row must be public.
            const between = path
                .slice(root.length + 1)
                .split('/')
                .slice(0, -1);
            let prefix = root;
            const reachable = between.every((segment) => {
                prefix = `${prefix}/${segment}`;
                return publicPaths.has(prefix);
            });
            if (reachable) ids.push(row.id);
        }
        subtrees.set(ancestor.id, ids);
    }
    return subtrees;
}

/**
 * Resolves the counts each destination is judged by: its own, except that a
 * department or a province carries the sum of its public subtree's
 * accommodations and events (its attractions stay its own, as on its page).
 *
 * @param params.rows - The whole public destination catalog.
 * @param params.countsOf - The destination's OWN counts.
 * @returns The counts keyed by destination id.
 */
export function resolveDestinationSubtreeCounts<T extends DestinationHierarchyRow>({
    rows,
    countsOf
}: {
    readonly rows: readonly T[];
    readonly countsOf: (row: T) => DestinationCounts;
}): ReadonlyMap<string, DestinationCounts> {
    const own = new Map<string, DestinationCounts>();
    for (const row of rows) {
        if (row.id) own.set(row.id, countsOf(row));
    }
    const counts = new Map(own);
    for (const [ancestorId, ids] of groupPublicSubtreeIds({ rows })) {
        let accommodationsCount = 0;
        let eventsCount = 0;
        for (const id of ids) {
            accommodationsCount += own.get(id)?.accommodationsCount ?? 0;
            eventsCount += own.get(id)?.eventsCount ?? 0;
        }
        counts.set(ancestorId, { ...own.get(ancestorId), accommodationsCount, eventsCount });
    }
    return counts;
}
