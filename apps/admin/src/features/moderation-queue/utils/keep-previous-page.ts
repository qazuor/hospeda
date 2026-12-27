/**
 * @file keep-previous-page.ts
 * @description Keeps the page on screen while the next one loads (AC-F2-1.10).
 */

import { hashKey, type QueryKey } from '@tanstack/react-query';

/**
 * Builds the `placeholderData` of a queue query. The previous page stays only when the page
 * is the one thing that changed: with another type or filter there is no placeholder, so the
 * queue shows its first load instead of items of another list.
 *
 * The query key has to be `[...queryKey, page]`, with everything but the page in `queryKey`.
 *
 * @param args.queryKey - The key of the queue without the page.
 * @returns The function to pass as `placeholderData`.
 *
 * @example
 * ```ts
 * useQuery({
 *     queryKey: [...queryKey, page],
 *     queryFn,
 *     placeholderData: keepPreviousPage({ queryKey })
 * });
 * ```
 */
export function keepPreviousPage({ queryKey }: { readonly queryKey: QueryKey }) {
    return <TData>(
        previousData: TData | undefined,
        previousQuery: { readonly queryKey: QueryKey } | undefined
    ): TData | undefined =>
        previousQuery && hashKey(previousQuery.queryKey.slice(0, -1)) === hashKey(queryKey)
            ? previousData
            : undefined;
}
