/**
 * @file account-tab-bar-autohide.test.ts
 * @description HOS-2756 visual review (owner decision): the account tab bar hides
 * on a scroll down, returns on a scroll up, stays while focus is inside it, and
 * publishes the room it takes as `--account-tab-bar-offset` so the StickySaveBar
 * can stack above it. The scroll decision itself is the MobileDock's
 * `resolveDockHidden`, covered by `test/lib/mobile-dock/mobile-dock-autohide.test.ts`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    ACCOUNT_TAB_BAR_HIDDEN_ATTR,
    ACCOUNT_TAB_BAR_MEDIA_QUERY,
    ACCOUNT_TAB_BAR_OFFSET_VAR,
    initAccountTabBarAutoHide,
    resolveTabBarOffset
} from '../../../src/lib/account-tab-bar/account-tab-bar-autohide';

describe('resolveTabBarOffset', () => {
    it('is the rounded-up bar height while shown on mobile', () => {
        expect(
            resolveTabBarOffset({ isMobile: true, hidden: false, measuredHeight: 64.2 })
        ).toEqual({ offsetPx: 65 });
    });

    it('is zero while hidden, so the save bar drops to the bottom', () => {
        expect(resolveTabBarOffset({ isMobile: true, hidden: true, measuredHeight: 64 })).toEqual({
            offsetPx: 0
        });
    });

    it('is zero on desktop, where the sidebar replaces the bar', () => {
        expect(resolveTabBarOffset({ isMobile: false, hidden: false, measuredHeight: 64 })).toEqual(
            { offsetPx: 0 }
        );
    });

    it('never goes negative', () => {
        expect(resolveTabBarOffset({ isMobile: true, hidden: false, measuredHeight: -3 })).toEqual({
            offsetPx: 0
        });
    });
});

describe('initAccountTabBarAutoHide', () => {
    const cleanups: Array<() => void> = [];
    const root = document.documentElement;

    beforeEach(() => {
        Object.defineProperty(root, 'scrollHeight', { configurable: true, value: 4000 });
    });

    afterEach(() => {
        for (const cleanup of cleanups.splice(0)) cleanup();
        vi.restoreAllMocks();
    });

    function setup({ matches = true }: { readonly matches?: boolean } = {}) {
        const bar = document.createElement('nav');
        bar.innerHTML = '<a href="/es/mi-cuenta/">Inicio</a>';
        document.body.append(bar);
        vi.spyOn(bar, 'getBoundingClientRect').mockReturnValue({ height: 64 } as DOMRect);

        let mediaMatches = matches;
        let changeListener: (() => void) | undefined;
        const media = {
            get matches() {
                return mediaMatches;
            },
            addEventListener: vi.fn((_type: string, listener: () => void) => {
                changeListener = listener;
            }),
            removeEventListener: vi.fn()
        } as unknown as MediaQueryList;
        const matchMedia = vi.fn(() => media);

        const frames: FrameRequestCallback[] = [];
        let scrollY = 200;
        const win = {
            get scrollY() {
                return scrollY;
            },
            innerHeight: 700,
            document,
            addEventListener: window.addEventListener.bind(window),
            removeEventListener: window.removeEventListener.bind(window),
            requestAnimationFrame: vi.fn((callback: FrameRequestCallback) => {
                frames.push(callback);
                return frames.length;
            }),
            cancelAnimationFrame: vi.fn()
        } as unknown as Window;

        const setY = (y: number) => {
            scrollY = y;
            window.dispatchEvent(new Event('scroll'));
            for (const frame of frames.splice(0)) frame(0);
        };
        const setMatches = (value: boolean) => {
            mediaMatches = value;
            changeListener?.();
        };

        const { cleanup } = initAccountTabBarAutoHide({ bar, win, matchMedia });
        cleanups.push(() => {
            cleanup();
            bar.remove();
        });
        return { bar, setY, setMatches, matchMedia, cleanup };
    }

    const offset = () => root.style.getPropertyValue(ACCOUNT_TAB_BAR_OFFSET_VAR);
    const hidden = (bar: HTMLElement) => bar.hasAttribute(ACCOUNT_TAB_BAR_HIDDEN_ATTR);

    it('listens to the account breakpoint and publishes the bar height at once', () => {
        const { matchMedia } = setup();

        expect(matchMedia).toHaveBeenCalledWith(ACCOUNT_TAB_BAR_MEDIA_QUERY);
        expect(offset()).toBe('64px');
    });

    it('hides on a scroll down and drops the offset, then returns on a scroll up', () => {
        const { bar, setY } = setup();

        setY(400);
        expect(hidden(bar)).toBe(true);
        expect(offset()).toBe('0px');

        setY(300);
        expect(hidden(bar)).toBe(false);
        expect(offset()).toBe('64px');
    });

    it('ignores movements inside the dead zone', () => {
        const { bar, setY } = setup();

        setY(205);
        expect(hidden(bar)).toBe(false);
    });

    it('stays visible near the top of the page', () => {
        const { bar, setY } = setup();

        setY(100);
        setY(110);
        expect(hidden(bar)).toBe(false);
    });

    it('comes back at the very bottom of the page', () => {
        const { bar, setY } = setup();

        setY(1000);
        expect(hidden(bar)).toBe(true);
        setY(3300);
        expect(hidden(bar)).toBe(false);
    });

    it('reveals when keyboard focus enters it, and does not hide while focused', () => {
        const { bar, setY } = setup();
        setY(400);

        const link = bar.querySelector('a') as HTMLAnchorElement;
        link.focus();
        bar.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
        expect(hidden(bar)).toBe(false);

        setY(800);
        expect(hidden(bar)).toBe(false);
    });

    it('never hides on desktop and publishes no offset there', () => {
        const { bar, setY } = setup({ matches: false });

        setY(400);
        expect(hidden(bar)).toBe(false);
        expect(offset()).toBe('0px');
    });

    it('reveals and republishes when the viewport crosses the breakpoint', () => {
        const { bar, setY, setMatches } = setup();
        setY(400);

        setMatches(false);
        expect(hidden(bar)).toBe(false);
        expect(offset()).toBe('0px');

        setMatches(true);
        expect(offset()).toBe('64px');
    });

    it('cleans up the attribute, the offset and the listeners', () => {
        const { bar, setY, cleanup } = setup();
        setY(400);

        cleanup();
        expect(hidden(bar)).toBe(false);
        expect(offset()).toBe('');

        setY(800);
        expect(hidden(bar)).toBe(false);
    });
});
