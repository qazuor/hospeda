/**
 * @file useCompareGuard.verticals.test.ts
 * @description HOS-3128: the guard bounds each vertical's selection by the SAME
 * catalog entitlement and `max_compare_items` limit (HOS-2961), and one
 * vertical's selection never counts against another's.
 */

import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    COMPARE_ENTITLEMENT_KEY,
    COMPARE_LIMIT_KEY,
    useCompareGuard
} from '../../src/hooks/useCompareGuard';
import { getCompareStore } from '../../src/store/compare-store';
import { COMPARE_VERTICALS } from '../../src/store/compare-verticals';

const mockEntitlements = vi.hoisted(() => ({
    value: {
        has: (_key: string) => false,
        limit: (_key: string) => -1,
        plan: null,
        isLoading: false,
        error: null as Error | null
    }
}));

vi.mock('../../src/hooks/useMyEntitlements', () => ({
    useMyEntitlements: () => mockEntitlements.value
}));

/** A plan that carries the comparison entitlement with a catalog cap. */
function asPlan(maxItems: number): void {
    mockEntitlements.value = {
        has: (key: string) => key === COMPARE_ENTITLEMENT_KEY,
        limit: (key: string) => (key === COMPARE_LIMIT_KEY ? maxItems : -1),
        plan: null,
        isLoading: false,
        error: null
    };
}

const reset = (): void => {
    for (const vertical of COMPARE_VERTICALS) getCompareStore(vertical).clear();
    localStorage.clear();
};

describe('useCompareGuard per vertical (HOS-3128)', () => {
    beforeEach(reset);
    afterEach(reset);

    it.each([
        'venue',
        'experience'
    ] as const)('%s: a tourist on the 2-item plan adds two and is blocked on the third', (vertical) => {
        // Arrange
        asPlan(2);
        const { result } = renderHook(() => useCompareGuard(vertical));

        // Act
        let third: ReturnType<typeof result.current.toggle> | undefined;
        act(() => {
            result.current.toggle('a');
        });
        act(() => {
            result.current.toggle('b');
        });
        act(() => {
            third = result.current.toggle('c');
        });

        // Assert
        expect(third).toEqual({ action: 'blocked', reason: 'limit' });
        expect(result.current.ids).toEqual(['a', 'b']);
        expect(result.current.isFull).toBe(true);
        expect(getCompareStore(vertical).getSnapshot().ids).toEqual(['a', 'b']);
    });

    it.each(['venue', 'experience'] as const)('%s: the 5-item plan holds five', (vertical) => {
        // Arrange
        asPlan(5);
        const { result } = renderHook(() => useCompareGuard(vertical));

        // Act
        for (const id of ['a', 'b', 'c', 'd', 'e']) {
            act(() => {
                result.current.toggle(id);
            });
        }

        // Assert
        expect(result.current.count).toBe(5);
        expect(result.current.maxItems).toBe(5);
    });

    it('answers upsell when the plan lacks the entitlement', () => {
        // Arrange
        mockEntitlements.value = { ...mockEntitlements.value, has: () => false };
        const { result } = renderHook(() => useCompareGuard('venue'));

        // Act
        let outcome: ReturnType<typeof result.current.toggle> | undefined;
        act(() => {
            outcome = result.current.toggle('a');
        });

        // Assert
        expect(outcome).toEqual({ action: 'blocked', reason: 'upsell' });
    });

    it('counts each vertical on its own: a full venue selection leaves experiences free', () => {
        // Arrange
        asPlan(2);
        const venue = renderHook(() => useCompareGuard('venue'));
        const experience = renderHook(() => useCompareGuard('experience'));

        // Act
        act(() => {
            venue.result.current.toggle('v1');
        });
        act(() => {
            venue.result.current.toggle('v2');
        });
        let outcome: ReturnType<typeof experience.result.current.toggle> | undefined;
        act(() => {
            outcome = experience.result.current.toggle('e1');
        });

        // Assert
        expect(venue.result.current.isFull).toBe(true);
        expect(outcome).toEqual({ action: 'added', reason: null });
        expect(experience.result.current.ids).toEqual(['e1']);
    });

    it('defaults to the accommodation store', () => {
        // Arrange
        asPlan(2);
        const { result } = renderHook(() => useCompareGuard());

        // Act
        act(() => {
            result.current.toggle('acc-1');
        });

        // Assert
        expect(getCompareStore('accommodation').getSnapshot().ids).toEqual(['acc-1']);
        expect(getCompareStore('venue').getSnapshot().ids).toEqual([]);
    });
});
