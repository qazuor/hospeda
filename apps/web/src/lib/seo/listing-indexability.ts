/** Shared robots decision for canonical collection landings backed by a public list. */
export function isListingIndexable({
    fetchOk,
    total
}: {
    readonly fetchOk: boolean;
    readonly total: number;
}): boolean {
    return fetchOk && total > 0;
}
