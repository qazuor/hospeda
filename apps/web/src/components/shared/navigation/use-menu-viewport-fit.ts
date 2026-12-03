/**
 * @file use-menu-viewport-fit.ts
 * @description Keeps the desktop avatar menu usable when it is taller than the
 * window (HOS-2757): on a 1366×600 window or at 150 % zoom its last items,
 * «Cerrar sesión» among them, were off screen with no way to reach them.
 *
 * - Publishes the trigger's bottom edge as `--user-menu-top` on the panel, so
 *   the stylesheet caps the panel at `100dvh` minus that offset and scrolls it
 *   inside (`UserMenu.module.css`). Recomputed on resize, because zoom changes
 *   it.
 * - Moves focus with ArrowDown/ArrowUp (wrapping), Home and End over the
 *   panel's focusable items, and scrolls any focused item into view, Tab
 *   included, so the keyboard reaches every item.
 *
 * The mobile account sheet (`AccountSheet`) is a separate drawer and does not
 * use this hook.
 */

import { type RefObject, useEffect } from 'react';

/** Keys that move focus inside the menu. */
const NAVIGATION_KEYS = ['ArrowDown', 'ArrowUp', 'Home', 'End'] as const;

/** What can take focus inside the panel. */
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled])';

/**
 * The index focus moves to for a key, or `null` when the key does not move it.
 *
 * @param input.current - Index of the focused item, `-1` when focus is outside.
 * @param input.count - How many focusable items the panel has.
 * @param input.key - `KeyboardEvent.key`.
 * @returns The next index, or `null`.
 */
export function nextMenuFocusIndex({
    current,
    count,
    key
}: {
    readonly current: number;
    readonly count: number;
    readonly key: string;
}): number | null {
    if (count === 0) return null;
    switch (key) {
        case 'ArrowDown':
            return current < 0 ? 0 : (current + 1) % count;
        case 'ArrowUp':
            return current < 0 ? count - 1 : (current - 1 + count) % count;
        case 'Home':
            return 0;
        case 'End':
            return count - 1;
        default:
            return null;
    }
}

/**
 * Fits the open menu to the viewport and makes every item reachable by keyboard.
 *
 * @param input.isOpen - Whether the panel is rendered.
 * @param input.menuRef - The panel (`role="menu"`).
 * @param input.triggerRef - The button that opens it.
 */
export function useMenuViewportFit({
    isOpen,
    menuRef,
    triggerRef
}: {
    readonly isOpen: boolean;
    readonly menuRef: RefObject<HTMLElement | null>;
    readonly triggerRef: RefObject<HTMLElement | null>;
}): void {
    useEffect(() => {
        const menu = menuRef.current;
        if (!isOpen || !menu) return;

        const place = (): void => {
            const bottom = triggerRef.current?.getBoundingClientRect().bottom ?? 0;
            menu.style.setProperty('--user-menu-top', `${Math.max(0, Math.round(bottom))}px`);
        };
        const onKeyDown = (event: KeyboardEvent): void => {
            if (!(NAVIGATION_KEYS as readonly string[]).includes(event.key)) return;
            // A field keeps its own arrow keys (a select changes value with them).
            const target = event.target;
            if (
                target instanceof HTMLSelectElement ||
                target instanceof HTMLInputElement ||
                target instanceof HTMLTextAreaElement
            ) {
                return;
            }
            const items = [...menu.querySelectorAll<HTMLElement>(FOCUSABLE)];
            const active = document.activeElement;
            const next = nextMenuFocusIndex({
                current: active instanceof HTMLElement ? items.indexOf(active) : -1,
                count: items.length,
                key: event.key
            });
            if (next === null) return;
            event.preventDefault();
            items[next]?.focus();
        };
        const onFocusIn = (event: FocusEvent): void => {
            if (event.target instanceof HTMLElement) {
                event.target.scrollIntoView({ block: 'nearest' });
            }
        };

        place();
        window.addEventListener('resize', place);
        menu.addEventListener('keydown', onKeyDown);
        menu.addEventListener('focusin', onFocusIn);
        return () => {
            window.removeEventListener('resize', place);
            menu.removeEventListener('keydown', onKeyDown);
            menu.removeEventListener('focusin', onFocusIn);
        };
    }, [isOpen, menuRef, triggerRef]);
}
