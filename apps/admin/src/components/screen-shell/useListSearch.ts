import type { z } from 'zod';

/** Validates URL fields independently; invalid fields fall back without discarding valid ones. */
export function parseListSearch<S extends z.ZodObject>({
    schema,
    defaults,
    input
}: {
    readonly schema: S;
    readonly defaults: z.output<S>;
    readonly input: Record<string, unknown>;
}): z.output<S> {
    const valid = Object.entries(schema.shape).flatMap(([key, field]) => {
        const value = input[key];
        if (value === undefined) return [];
        // The router decodes JSON scalar values in query strings.
        const result = field.safeParse(
            (key === 'q' || key === 'search') && typeof value === 'number' ? String(value) : value
        );
        return result.success ? [[key, result.data]] : [];
    });
    return schema.parse({ ...defaults, ...Object.fromEntries(valid) });
}

/** Controls a paginated list using the current route's validated search and navigation adapter. */
export function useListSearch<S extends z.ZodObject>({
    schema,
    defaults,
    search,
    navigate
}: {
    readonly schema: S;
    readonly defaults: z.output<S> & { readonly page: number; readonly pageSize: number };
    readonly search: z.output<S> & { readonly page: number; readonly pageSize: number };
    readonly navigate: (search: Partial<z.output<S>>) => void;
}) {
    const isFilter = (key: string) => !['page', 'pageSize', 'sort', 'order'].includes(key);
    const hasChanged = (
        key: string,
        before: Record<string, unknown>,
        after: Record<string, unknown>
    ) => JSON.stringify(before[key]) !== JSON.stringify(after[key]);
    const keys = Object.keys(schema.shape);
    const write = (next: z.output<S>) => {
        navigate(
            Object.fromEntries(
                keys.filter((key) => hasChanged(key, defaults, next)).map((key) => [key, next[key]])
            ) as Partial<z.output<S>>
        );
    };
    return {
        search,
        setSearch: (patch: Partial<z.output<S>>) => {
            const next = parseListSearch({ schema, defaults, input: { ...search, ...patch } });
            const resetPage = keys.some((key) => key !== 'page' && hasChanged(key, search, next));
            write(resetPage ? { ...next, page: defaults.page } : next);
        },
        clearFilters: () => write({ ...defaults, pageSize: search.pageSize }),
        hasActiveFilters: keys.some((key) => isFilter(key) && hasChanged(key, defaults, search))
    };
}
