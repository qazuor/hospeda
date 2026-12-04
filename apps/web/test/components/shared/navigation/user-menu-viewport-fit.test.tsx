/**
 * @file user-menu-viewport-fit.test.tsx
 * @description HOS-2757: on desktop the avatar menu grew past the viewport (on a
 * 1366×600 window or at 150 % zoom) and had no internal scroll, so «Cerrar
 * sesión», the last item, could not be reached.
 *
 * - The panel's height is capped to the viewport below its trigger and it
 *   scrolls inside, without chaining the scroll to the page.
 * - The keyboard reaches every item (Tab natively; arrows, Home and End here)
 *   and the focused item is scrolled into view.
 *
 * jsdom has no layout, so the CSS contract is asserted on the stylesheet and
 * the behaviour on a harness that uses the same hook.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    nextMenuFocusIndex,
    useMenuViewportFit
} from '../../../../src/components/shared/navigation/use-menu-viewport-fit';

const NAV = resolve(__dirname, '../../../../src/components/shared/navigation');
const css = readFileSync(resolve(NAV, 'UserMenu.module.css'), 'utf8');
const menuRule = css.match(/\n\.menu \{[^}]*\}/)?.[0] ?? '';

describe('avatar menu panel fits the viewport (HOS-2757)', () => {
    it('caps its height to the viewport below the trigger', () => {
        expect(menuRule).toMatch(/max-height:\s*calc\(100dvh - var\(--user-menu-top/);
    });

    it('scrolls inside, and the scroll does not chain to the page', () => {
        expect(menuRule).toMatch(/overflow-y:\s*auto/);
        expect(menuRule).toMatch(/overscroll-behavior:\s*contain/);
        expect(menuRule).not.toMatch(/overflow:\s*hidden/);
    });

    it('is wired into the user menu, not into the mobile account sheet', () => {
        const userMenu = readFileSync(resolve(NAV, 'UserMenu.client.tsx'), 'utf8');
        const sheet = readFileSync(resolve(NAV, 'AccountSheet.client.tsx'), 'utf8');
        expect(userMenu).toContain('useMenuViewportFit({ isOpen, menuRef, triggerRef })');
        expect(sheet).not.toContain('useMenuViewportFit');
    });
});

describe('nextMenuFocusIndex', () => {
    it('moves down and up, wrapping at both ends', () => {
        expect(nextMenuFocusIndex({ current: 0, count: 3, key: 'ArrowDown' })).toBe(1);
        expect(nextMenuFocusIndex({ current: 2, count: 3, key: 'ArrowDown' })).toBe(0);
        expect(nextMenuFocusIndex({ current: 0, count: 3, key: 'ArrowUp' })).toBe(2);
    });

    it('jumps to the first and last item, and starts at the first from outside', () => {
        expect(nextMenuFocusIndex({ current: 1, count: 3, key: 'Home' })).toBe(0);
        expect(nextMenuFocusIndex({ current: 1, count: 3, key: 'End' })).toBe(2);
        expect(nextMenuFocusIndex({ current: -1, count: 3, key: 'ArrowDown' })).toBe(0);
    });

    it('ignores other keys and an empty menu', () => {
        expect(nextMenuFocusIndex({ current: 1, count: 3, key: 'a' })).toBeNull();
        expect(nextMenuFocusIndex({ current: -1, count: 0, key: 'ArrowDown' })).toBeNull();
    });
});

function Harness() {
    const menuRef = useRef<HTMLDivElement>(null);
    const triggerRef = useRef<HTMLButtonElement>(null);
    useMenuViewportFit({ isOpen: true, menuRef, triggerRef });
    return (
        <div>
            <button
                ref={triggerRef}
                type="button"
            >
                trigger
            </button>
            <div
                ref={menuRef}
                role="menu"
            >
                <a
                    href="#a"
                    role="menuitem"
                >
                    Primero
                </a>
                <a
                    href="#b"
                    role="menuitem"
                >
                    Segundo
                </a>
                <button
                    type="button"
                    role="menuitem"
                >
                    Cerrar sesión
                </button>
            </div>
        </div>
    );
}

describe('useMenuViewportFit', () => {
    const scrollIntoView = vi.fn();

    beforeEach(() => {
        Element.prototype.scrollIntoView = scrollIntoView;
    });
    afterEach(() => {
        scrollIntoView.mockReset();
    });

    it('reaches «Cerrar sesión» with the arrows and scrolls it into view', () => {
        // Arrange
        render(<Harness />);
        const menu = screen.getByRole('menu');
        screen.getByText('Primero').focus();

        // Act
        fireEvent.keyDown(menu, { key: 'End' });

        // Assert
        expect(document.activeElement).toBe(screen.getByText('Cerrar sesión'));
        expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
    });

    it('scrolls a Tab-focused item into view as well', () => {
        render(<Harness />);
        fireEvent.focusIn(screen.getByText('Segundo'));
        expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
    });

    it('exposes the trigger bottom as the panel top offset', () => {
        render(<Harness />);
        expect(screen.getByRole('menu').style.getPropertyValue('--user-menu-top')).toMatch(/px$/);
    });
});
