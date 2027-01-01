/**
 * @file unit-finder-cards.ts
 * @description Shows, sorts and hides the unit cards the server already drew (HOS-55). It moves
 * the cards in the document, not with CSS, so the keyboard and a screen reader follow what is seen.
 */

/** The list item of each card, by group id, in the owner's order. */
export type UnitCardItems = ReadonlyMap<string, HTMLElement>;

/**
 * Finds the cards of the section.
 *
 * @param input.section - The units section of the page.
 */
export function readUnitCardItems({ section }: { readonly section: Element }): UnitCardItems {
    const items = new Map<string, HTMLElement>();
    for (const card of section.querySelectorAll<HTMLElement>('article[data-unit-group-id]')) {
        const item = card.closest('li');
        const { unitGroupId } = card.dataset;
        if (item && unitGroupId) items.set(unitGroupId, item);
    }
    return items;
}

/**
 * Leaves on show only the given cards, in the given order. A hidden card leaves the tab order and
 * the accessibility tree.
 *
 * @param input.items - The cards, from {@link readUnitCardItems}.
 * @param input.shownIds - The groups on show; omit it to go back to what the server drew.
 * @param input.areNested - Whether the cards are under a heading of their own level: their names
 * then go one level below it.
 */
export function arrangeUnitCards({
    items,
    shownIds = [...items.keys()],
    areNested = false
}: {
    readonly items: UnitCardItems;
    readonly shownIds?: readonly string[];
    readonly areNested?: boolean;
}): void {
    const shown = shownIds.flatMap((id) => items.get(id) ?? []);
    const hidden = [...items.values()].filter((item) => !shown.includes(item));
    for (const item of shown) item.hidden = false;
    for (const item of hidden) item.hidden = true;
    for (const item of items.values()) {
        const name = item.querySelector('h3');
        if (areNested) name?.setAttribute('aria-level', '4');
        else name?.removeAttribute('aria-level');
    }

    const ordered = [...shown, ...hidden];
    const list = ordered[0]?.parentElement;
    if (!list) return;
    const current = [...list.children].filter((child) => ordered.includes(child as HTMLElement));
    if (current.some((child, index) => child !== ordered[index])) list.append(...ordered);
}
