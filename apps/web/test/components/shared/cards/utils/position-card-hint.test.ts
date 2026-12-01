/**
 * @file position-card-hint.test.ts
 * @description The card metadata hint opens next to the control that opened
 * it — not in one fixed spot of the viewport, which is what every hint did
 * while it relied on the UA popover default.
 */

import { describe, expect, it } from 'vitest';
import { positionCardHint } from '../../../../../src/components/shared/cards/utils/position-card-hint';

const viewport = { width: 400, height: 800 } as const;
const hint = { width: 120, height: 40 } as const;

/** Builds a trigger rect at (left, top) with the given size. */
const rect = ({
    left,
    top,
    width = 44,
    height = 44
}: {
    left: number;
    top: number;
    width?: number;
    height?: number;
}) => ({ left, top, width, height, right: left + width, bottom: top + height });

describe('positionCardHint', () => {
    it('opens centred below its trigger', () => {
        // Arrange
        const trigger = rect({ left: 140, top: 300 });

        // Act
        const result = positionCardHint({ trigger, hint, viewport, offset: 6 });

        // Assert
        expect(result).toEqual({ top: 350, left: 102, placement: 'below' });
    });

    it('two triggers in different places open their hints in different places', () => {
        const a = positionCardHint({
            trigger: rect({ left: 40, top: 100 }),
            hint,
            viewport,
            offset: 6
        });
        const b = positionCardHint({
            trigger: rect({ left: 240, top: 500 }),
            hint,
            viewport,
            offset: 6
        });

        expect(a).not.toEqual(b);
    });

    it('flips above the trigger when there is no room below', () => {
        const trigger = rect({ left: 140, top: 740 });

        const result = positionCardHint({ trigger, hint, viewport, offset: 6 });

        expect(result.placement).toBe('above');
        expect(result.top).toBe(740 - 6 - 40);
    });

    it('stays below when there is no room above either', () => {
        const trigger = rect({ left: 140, top: 10, height: 770 });

        const result = positionCardHint({ trigger, hint, viewport, offset: 6 });

        expect(result.placement).toBe('below');
    });

    it('clamps to the left edge of the viewport', () => {
        const trigger = rect({ left: 0, top: 300, width: 20 });

        const result = positionCardHint({ trigger, hint, viewport, offset: 6 });

        expect(result.left).toBe(8);
    });

    it('clamps to the right edge of the viewport', () => {
        const trigger = rect({ left: 380, top: 300, width: 20 });

        const result = positionCardHint({ trigger, hint, viewport, offset: 6 });

        expect(result.left).toBe(400 - 8 - 120);
    });
});
