/**
 * @file unit-search-scroll.ts
 * @description Takes a visitor who arrives from a search to the units (HOS-55). The browser does
 * not do it: no element is called `unidades?minGuests=8`. Nor can the finder, which does not start
 * until it is near the screen.
 */

import { scrollToListingSection } from '../listing-detail/section-scroll';
import { readStickyOffset, SECTION_SCROLL_GAP_PX } from '../listing-detail/sticky-offset';
import { isUnitSearchHash, UNITS_ANCHOR } from './search-carryover';

/** Marks, in the state of the history entry, that it was already taken to the units. */
const DONE = 'hasShownUnits';

function scrollToUnits(): void {
    if (!isUnitSearchHash(window.location.hash)) return;
    const target = document.getElementById(UNITS_ANCHOR);
    const state: unknown = window.history.state;
    if (!target) return;
    if (typeof state === 'object' && state !== null) {
        // Coming back or reloading leaves the page where the visitor had it.
        if (DONE in state) return;
        window.history.replaceState({ ...state, [DONE]: true }, '');
    }
    scrollToListingSection({
        target,
        readOffset: () =>
            readStickyOffset({
                nav: document.querySelector<HTMLElement>('[data-listing-section-tabs]')
            }),
        gap: SECTION_SCROLL_GAP_PX,
        reduceMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
        win: window
    });
}

let isStarted = false;

/** Starts listening. Safe to call more than once. */
export function initUnitSearchScroll(): void {
    if (isStarted) return;
    isStarted = true;
    document.addEventListener('astro:page-load', scrollToUnits);
    window.addEventListener('hashchange', scrollToUnits);
}
