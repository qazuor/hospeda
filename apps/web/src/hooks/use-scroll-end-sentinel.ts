/**
 * @file use-scroll-end-sentinel.ts
 * @description Tells whether the end of a scrolling region is on screen, by
 * watching a sentinel element placed after its last item (HOS-2756 visual
 * review). A caller paints a «there is more below» fade while `atEnd` is false.
 *
 * The observer uses the implicit root: an intersection is clipped by every
 * scrolling ancestor, so the sentinel counts as visible only when it is
 * visible INSIDE the region that scrolls, with no need to find that region.
 *
 * The sentinel is taken through a callback ref because it usually lives inside
 * a dialog that mounts on open: a plain ref would be read before it exists.
 *
 * @module hooks/use-scroll-end-sentinel
 */

import { useEffect, useState } from 'react';

/** What {@link useScrollEndSentinel} returns. */
export interface UseScrollEndSentinelResult {
    /** Callback ref for the sentinel element (after the last item). */
    readonly sentinelRef: (node: HTMLElement | null) => void;
    /**
     * True while the sentinel is visible, i.e. there is nothing more to scroll.
     * Also true before the first observation and where `IntersectionObserver`
     * is missing, so no fade ever promises content that may not exist.
     */
    readonly atEnd: boolean;
}

/**
 * Watches a sentinel at the end of a scrolling region.
 *
 * @returns The sentinel callback ref and whether the end is visible.
 */
export function useScrollEndSentinel(): UseScrollEndSentinelResult {
    const [sentinel, setSentinel] = useState<HTMLElement | null>(null);
    const [atEnd, setAtEnd] = useState(true);

    useEffect(() => {
        if (!sentinel || typeof IntersectionObserver === 'undefined') {
            setAtEnd(true);
            return;
        }
        const observer = new IntersectionObserver((entries) => {
            const last = entries[entries.length - 1];
            if (last) setAtEnd(last.isIntersecting);
        });
        observer.observe(sentinel);
        return () => observer.disconnect();
    }, [sentinel]);

    return { sentinelRef: setSentinel, atEnd };
}
