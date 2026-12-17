/** Determines which departures from cached HTML are still upcoming at the given time. */
export function getDepartureVisibility({
    startsAt,
    now
}: {
    readonly startsAt: readonly string[];
    readonly now: number;
}): { readonly visibleRows: readonly boolean[]; readonly showSection: boolean } {
    const visibleRows = startsAt.map((value) => Date.parse(value) > now);
    return { visibleRows, showSection: visibleRows.some(Boolean) };
}
