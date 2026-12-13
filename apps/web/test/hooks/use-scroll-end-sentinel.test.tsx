/**
 * @file use-scroll-end-sentinel.test.tsx
 * @description HOS-2756 visual review: the MainMenu «more below» fade follows a
 * sentinel at the end of the scroll area. `atEnd` is true until the observer
 * says otherwise, flips with the sentinel's visibility, and the observer is
 * released on unmount.
 */

import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useScrollEndSentinel } from '../../src/hooks/use-scroll-end-sentinel';

type Callback = (entries: readonly Pick<IntersectionObserverEntry, 'isIntersecting'>[]) => void;

const observers: {
    callback: Callback;
    observe: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
}[] = [];
const OriginalObserver = globalThis.IntersectionObserver;

beforeEach(() => {
    observers.length = 0;
    class FakeObserver {
        readonly observe = vi.fn();
        readonly disconnect = vi.fn();
        constructor(callback: Callback) {
            observers.push({ callback, observe: this.observe, disconnect: this.disconnect });
        }
    }
    globalThis.IntersectionObserver = FakeObserver as unknown as typeof IntersectionObserver;
});

afterEach(() => {
    globalThis.IntersectionObserver = OriginalObserver;
});

function Probe() {
    const { sentinelRef, atEnd } = useScrollEndSentinel();
    return (
        <div>
            <output data-testid="state">{atEnd ? 'end' : 'more'}</output>
            <div ref={sentinelRef} />
        </div>
    );
}

describe('useScrollEndSentinel', () => {
    it('starts at the end, so no fade is promised before the first observation', () => {
        // Arrange / Act
        const { getByTestId } = render(<Probe />);

        // Assert
        expect(getByTestId('state').textContent).toBe('end');
        expect(observers).toHaveLength(1);
        expect(observers[0]?.observe).toHaveBeenCalledTimes(1);
    });

    it('reports more content while the sentinel is hidden and the end once it shows', () => {
        // Arrange
        const { getByTestId } = render(<Probe />);
        const observer = observers[0];
        if (!observer) throw new Error('observer not created');

        // Act
        act(() => observer.callback([{ isIntersecting: false }]));

        // Assert
        expect(getByTestId('state').textContent).toBe('more');

        // Act
        act(() => observer.callback([{ isIntersecting: true }]));

        // Assert
        expect(getByTestId('state').textContent).toBe('end');
    });

    it('disconnects the observer on unmount', () => {
        // Arrange
        const { unmount } = render(<Probe />);

        // Act
        unmount();

        // Assert
        expect(observers[0]?.disconnect).toHaveBeenCalledTimes(1);
    });

    it('stays at the end where IntersectionObserver is missing', () => {
        // Arrange
        // @ts-expect-error -- simulating an environment without the API
        globalThis.IntersectionObserver = undefined;

        // Act
        const { getByTestId } = render(<Probe />);

        // Assert
        expect(getByTestId('state').textContent).toBe('end');
    });
});
