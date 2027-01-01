/**
 * @file unit-photo-buttons.ts
 * @description "See its photos" on a unit card (HOS-55): picks the chip of the group, takes the
 * visitor up to the gallery and leaves the focus on that chip, which says what is now on show.
 *
 * The buttons come from the server hidden. The gallery shows them once it can answer, so without
 * JavaScript no button does nothing.
 */

import { scrollToListingSection } from '../listing-detail/section-scroll';
import { readStickyOffset, SECTION_SCROLL_GAP_PX } from '../listing-detail/sticky-offset';

const BUTTON = '[data-unit-photos]';

/** Takes the page to the gallery and the focus to the chip, which must already be pressed. */
function revealChip({ root, id }: { readonly root: HTMLElement; readonly id: string }): void {
    const chip = root.querySelector<HTMLElement>(`[data-photo-filter="${id}"]`);
    if (!chip) return;
    chip.focus({ preventScroll: true });
    // The row scrolls sideways on a phone; `scrollIntoView` would also move the page.
    const row = chip.parentElement;
    if (row) row.scrollLeft += chip.getBoundingClientRect().left - row.getBoundingClientRect().left;
    scrollToListingSection({
        target: root,
        readOffset: () =>
            readStickyOffset({
                nav: document.querySelector<HTMLElement>('[data-listing-section-tabs]')
            }),
        gap: SECTION_SCROLL_GAP_PX,
        reduceMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
        win: window
    });
}

/**
 * Shows the buttons of the groups that have a chip and makes them work.
 *
 * @param input.root - The gallery that holds the chips.
 * @param input.groupIds - The groups with a chip.
 * @param input.select - Filters the gallery; the chip must be pressed when it returns.
 * @returns `cleanup`, which hides the buttons again.
 */
export function bindUnitPhotoButtons({
    root,
    groupIds,
    select
}: {
    readonly root: HTMLElement;
    readonly groupIds: readonly string[];
    readonly select: (id: string) => void;
}): { readonly cleanup: () => void } {
    const setHidden = (hidden: boolean): void => {
        for (const button of document.querySelectorAll<HTMLElement>(BUTTON)) {
            if (groupIds.includes(button.dataset.unitPhotos ?? '')) button.hidden = hidden;
        }
    };
    const onClick = (event: MouseEvent): void => {
        if (!(event.target instanceof Element)) return;
        const id = event.target.closest<HTMLElement>(BUTTON)?.dataset.unitPhotos;
        if (!id || !groupIds.includes(id)) return;
        select(id);
        revealChip({ root, id });
    };
    const show = (): void => setHidden(false);

    show();
    // The cards may still be on their way when the gallery starts.
    document.addEventListener('DOMContentLoaded', show);
    document.addEventListener('click', onClick);
    return {
        cleanup: () => {
            document.removeEventListener('DOMContentLoaded', show);
            document.removeEventListener('click', onClick);
            setHidden(true);
        }
    };
}
