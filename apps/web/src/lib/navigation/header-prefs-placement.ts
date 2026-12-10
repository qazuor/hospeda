/**
 * @file header-prefs-placement.ts
 * @description Decides where the language and theme switchers live on the desktop
 * header (>=1025px): in the bar when they fit, in the settings menu when they do
 * not (HOS-2963). Never in both.
 *
 * The decision is MEASURED, not hard-coded: the header is put in «bar» placement,
 * and if its flex row then overflows (the inner row is wider than its box, or the
 * page scrolls horizontally) the switchers move to the menu. Because the nav,
 * the sign-in label and the locale all change the real width (es/en/pt), no
 * pixel breakpoint can be right for all of them; a measurement always is.
 *
 * The result is a pure function of the current widths, so there is no state to
 * oscillate: resizing back and forth always lands on the same answer.
 */

/** Where the language/theme switchers are rendered. */
export type PrefsPlacement = 'bar' | 'menu';

/** Minimum viewport width of the desktop header (px). Below it, mobile owns the header. */
export const DESKTOP_HEADER_MIN_WIDTH = 1025;

/** Input of {@link isRowOverflowing}. */
export interface RowOverflowInput {
    /** `scrollWidth` of the header's flex row (includes overflowing content). */
    readonly rowScrollWidth: number;
    /** `clientWidth` of the header's flex row. */
    readonly rowClientWidth: number;
    /** `scrollWidth` of the document element. */
    readonly docScrollWidth: number;
    /** `clientWidth` of the document element (the viewport). */
    readonly docClientWidth: number;
}

/**
 * True when anything in the header row (or the page) is wider than its box.
 *
 * @param input - Measured widths.
 * @returns Whether the row overflows.
 */
export function isRowOverflowing({
    rowScrollWidth,
    rowClientWidth,
    docScrollWidth,
    docClientWidth
}: RowOverflowInput): boolean {
    return rowScrollWidth > rowClientWidth || docScrollWidth > docClientWidth;
}

/** Input of {@link resolvePrefsPlacement}. */
export interface ResolvePrefsPlacementInput {
    /** Viewport width in CSS px. */
    readonly viewportWidth: number;
    /** Measures overflow while the header is in «bar» placement. */
    readonly overflowsWithPrefsInBar: () => boolean;
}

/**
 * Picks the placement for the current width.
 *
 * @param input - Viewport width and a probe that measures overflow in «bar» placement.
 * @returns `'bar'` when the switchers fit next to the nav, otherwise `'menu'`.
 */
export function resolvePrefsPlacement({
    viewportWidth,
    overflowsWithPrefsInBar
}: ResolvePrefsPlacementInput): PrefsPlacement {
    if (viewportWidth < DESKTOP_HEADER_MIN_WIDTH) return 'menu';
    return overflowsWithPrefsInBar() ? 'menu' : 'bar';
}

/** Input of {@link applyHeaderPrefsPlacement}. */
export interface ApplyHeaderPrefsPlacementInput {
    /** The `[data-header]` element. */
    readonly header: HTMLElement;
    /** Document used to read the viewport/page widths. */
    readonly doc: Document;
}

/**
 * Measures and writes `data-prefs="bar|menu"` on the header. The CSS reads that
 * attribute to show either the standalone switchers or the settings menu.
 *
 * Runs synchronously (set «bar», read layout, maybe flip to «menu») so the
 * browser never paints the intermediate state.
 *
 * @param input - Header element and document.
 * @returns The placement that was applied.
 */
export function applyHeaderPrefsPlacement({
    header,
    doc
}: ApplyHeaderPrefsPlacementInput): PrefsPlacement {
    const row = header.querySelector<HTMLElement>('.header__inner');
    const root = doc.documentElement;
    const placement = resolvePrefsPlacement({
        viewportWidth: root.clientWidth,
        overflowsWithPrefsInBar: () => {
            header.setAttribute('data-prefs', 'bar');
            if (!row) return false;
            return isRowOverflowing({
                rowScrollWidth: row.scrollWidth,
                rowClientWidth: row.clientWidth,
                docScrollWidth: root.scrollWidth,
                docClientWidth: root.clientWidth
            });
        }
    });
    header.setAttribute('data-prefs', placement);
    return placement;
}
