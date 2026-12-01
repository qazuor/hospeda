/**
 * @file position-card-hint.ts
 * @description Computes where a card metadata hint (a fixed-position native
 * popover) opens, relative to the control that opened it.
 */

/** Minimum distance in px kept between the hint and the viewport edges. */
const EDGE_MARGIN = 8;

/** The trigger's bounding box, as returned by `getBoundingClientRect()`. */
export interface HintTriggerRect {
    readonly top: number;
    readonly left: number;
    readonly width: number;
    readonly bottom: number;
}

/** Input for {@link positionCardHint}. */
export interface PositionCardHintInput {
    readonly trigger: HintTriggerRect;
    readonly hint: { readonly width: number; readonly height: number };
    readonly viewport: { readonly width: number; readonly height: number };
    /** Gap in px between the trigger and the hint. */
    readonly offset: number;
}

/** Viewport coordinates for the hint's top-left corner. */
export interface CardHintPosition {
    readonly top: number;
    readonly left: number;
    readonly placement: 'below' | 'above';
}

/**
 * Places the hint centred below its trigger, flips it above when it would
 * overflow the bottom of the viewport (and fits above), and clamps it
 * horizontally inside the viewport.
 */
export function positionCardHint({
    trigger,
    hint,
    viewport,
    offset
}: PositionCardHintInput): CardHintPosition {
    const belowTop = trigger.bottom + offset;
    const aboveTop = trigger.top - offset - hint.height;
    const fitsBelow = belowTop + hint.height <= viewport.height - EDGE_MARGIN;
    const fitsAbove = aboveTop >= EDGE_MARGIN;
    const placement = !fitsBelow && fitsAbove ? 'above' : 'below';

    const centredLeft = trigger.left + trigger.width / 2 - hint.width / 2;
    const maxLeft = viewport.width - EDGE_MARGIN - hint.width;
    const left = Math.max(EDGE_MARGIN, Math.min(centredLeft, maxLeft));

    return { top: placement === 'above' ? aboveTop : belowTop, left, placement };
}
