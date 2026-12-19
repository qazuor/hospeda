/**
 * @file destination-breadcrumb.ts
 * @description Builds the ancestor breadcrumb items of a destination detail page
 * from the ancestor chain the API returns (root to direct parent), so the visible
 * breadcrumb and the BreadcrumbList JSON-LD show the real hierarchy even though
 * destination URLs are flat (HOS-3154: `/destinos/chajari/` still sits under
 * `Departamento Federación`). Links always use the flat `destinos/<slug>` form.
 */

/** One breadcrumb ancestor: a visible label and the locale-relative flat path. */
export interface DestinationAncestorBreadcrumbItem {
    readonly label: string;
    readonly path: string;
}

/** Result of {@link buildDestinationAncestorItems}. */
export interface DestinationAncestorBreadcrumbResult {
    readonly items: readonly DestinationAncestorBreadcrumbItem[];
    /** True when the chain could not be read or an ancestor was unusable. */
    readonly degraded: boolean;
}

/**
 * Turns the settled `getAncestors` read into flat breadcrumb ancestors.
 *
 * An ancestor without a name or slug is omitted (never slug-formatted into a
 * fake label) and flags the result as degraded so the caller keeps the page out
 * of the shared cache. A failed read yields no ancestors, also degraded.
 *
 * @param params - `settled`: the settled `destinationsApi.getAncestors` promise.
 * @returns The ordered items (root first) and whether the read was degraded.
 */
export function buildDestinationAncestorItems({
    settled
}: {
    readonly settled: PromiseSettledResult<unknown>;
}): DestinationAncestorBreadcrumbResult {
    if (settled.status === 'rejected') return { items: [], degraded: true };
    const value = settled.value as {
        readonly ok?: boolean;
        readonly data?: { readonly ancestors?: unknown } | null;
    } | null;
    if (!value?.ok) return { items: [], degraded: true };
    const ancestors = value.data?.ancestors;
    if (!Array.isArray(ancestors)) return { items: [], degraded: true };

    let degraded = false;
    const items: DestinationAncestorBreadcrumbItem[] = [];
    for (const ancestor of ancestors as ReadonlyArray<{ name?: unknown; slug?: unknown }>) {
        const name = typeof ancestor?.name === 'string' ? ancestor.name.trim() : '';
        const slug = typeof ancestor?.slug === 'string' ? ancestor.slug.trim() : '';
        if (!name || !slug) {
            degraded = true;
            continue;
        }
        items.push({ label: name, path: `destinos/${slug}` });
    }
    return { items, degraded };
}
