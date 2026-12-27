/**
 * @file tablist.ts
 * @description What every scripted WAI-ARIA tab list shares: which tab a key moves to, and
 * keeping the selected tab in view on a list that scrolls sideways. Free of any page's own
 * concepts, so the help landing and the pricing page load the same code.
 *
 * @module lib/ui/tablist
 */

/**
 * The tab a key moves to (WAI-ARIA tabs: arrows wrap, Home and End jump).
 *
 * @param args.key - `KeyboardEvent.key`
 * @param args.current - Index of the selected tab
 * @param args.count - How many tabs there are
 * @returns The index to select, or `undefined` for a key tabs ignore
 */
export function nextTabIndex({
    key,
    current,
    count
}: {
    readonly key: string;
    readonly current: number;
    readonly count: number;
}): number | undefined {
    const last = count - 1;
    switch (key) {
        case 'ArrowRight':
            return current >= last ? 0 : current + 1;
        case 'ArrowLeft':
            return current <= 0 ? last : current - 1;
        case 'Home':
            return 0;
        case 'End':
            return last;
        default:
            return undefined;
    }
}

/**
 * The horizontal scroll that brings a tab fully into view in a scrollable
 * tablist (narrow screens keep the five tabs on one row, HOS-2552). Moves as
 * little as possible: a tab already in view keeps the current scroll.
 *
 * @param args.tabStart - The tab's left edge, in tablist content coordinates
 * @param args.tabWidth - The tab's width
 * @param args.viewStart - The tablist's current `scrollLeft`
 * @param args.viewWidth - The tablist's visible width (`clientWidth`)
 * @returns The `scrollLeft` to set
 */
export function tabScrollLeft({
    tabStart,
    tabWidth,
    viewStart,
    viewWidth
}: {
    readonly tabStart: number;
    readonly tabWidth: number;
    readonly viewStart: number;
    readonly viewWidth: number;
}): number {
    if (tabStart < viewStart) {
        return tabStart;
    }
    const tabEnd = tabStart + tabWidth;
    if (tabEnd > viewStart + viewWidth) {
        return Math.min(tabStart, tabEnd - viewWidth);
    }
    return viewStart;
}

/**
 * Scrolls the tablist (never the page) so the tab is fully visible.
 *
 * @param args.tablist - The scrolling tab list
 * @param args.tab - The tab to bring into view
 */
export function revealTab({
    tablist,
    tab
}: {
    readonly tablist: HTMLElement;
    readonly tab: HTMLElement;
}): void {
    const listBox = tablist.getBoundingClientRect();
    const tabBox = tab.getBoundingClientRect();
    tablist.scrollLeft = tabScrollLeft({
        tabStart: tabBox.left - listBox.left + tablist.scrollLeft,
        tabWidth: tabBox.width,
        viewStart: tablist.scrollLeft,
        viewWidth: tablist.clientWidth
    });
}
