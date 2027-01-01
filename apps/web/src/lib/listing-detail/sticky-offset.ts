/**
 * @file sticky-offset.ts
 * @description How much of the top of a listing page is covered by what stays pinned there.
 */

/** Extra breathing room kept between the sticky band and a section it scrolled to. */
export const SECTION_SCROLL_GAP_PX = 8;
const FALLBACK_NAVBAR_PX = 80;
const FALLBACK_WAVE_BAR_PX = 72;

/** Reads a pixel-valued CSS custom property from the root, with a fallback. */
function readPxVar({
    name,
    fallback
}: {
    readonly name: string;
    readonly fallback: number;
}): number {
    const raw = getComputedStyle(document.documentElement).getPropertyValue(name);
    const parsed = Number.parseFloat(raw);
    return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * Height of everything that is pinned above the sections: navbar + wave band + this bar.
 * The stuck position of the bar is read from its computed `top`, which already follows
 * the wave band sliding in and out; the CSS variables are only the fallback (no layout).
 *
 * @param input.nav - The bar (`[data-listing-section-tabs]`), or `null` when it is not there.
 */
export function readStickyOffset({ nav }: { readonly nav: HTMLElement | null }): number {
    const stuckTop = nav ? Number.parseFloat(getComputedStyle(nav).top) : Number.NaN;
    const above = Number.isFinite(stuckTop)
        ? stuckTop
        : readPxVar({ name: '--navbar-height', fallback: FALLBACK_NAVBAR_PX }) +
          readPxVar({ name: '--wave-bar-compact', fallback: FALLBACK_WAVE_BAR_PX });
    return above + (nav?.offsetHeight ?? 0);
}
