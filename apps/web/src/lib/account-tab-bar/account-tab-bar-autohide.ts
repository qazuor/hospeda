/**
 * @file account-tab-bar-autohide.ts
 * @description Hide-on-scroll for the account bottom tab bar (HOS-2756 visual
 * review, owner decision): the bar slides away while the user scrolls DOWN and
 * comes back on a scroll UP, on every /mi-cuenta page.
 *
 * The decision is the public MobileDock's {@link resolveDockHidden}, reused as
 * is: always visible near the top and at the page end, an 8px dead zone against
 * inertial bounce, and visible while keyboard focus is inside the bar. This
 * module only wires it to the bar and publishes the room the bar takes:
 * `--account-tab-bar-offset` on the root is the bar's height while it is shown
 * below 64rem, and `0px` while hidden or on desktop. `StickySaveBar` stacks on
 * that offset, so it rides above the bar and drops to the bottom when the bar
 * goes away; the Toast region clears it too.
 *
 * @module lib/account-tab-bar/account-tab-bar-autohide
 */

import { resolveDockHidden } from '@/lib/mobile-dock/mobile-dock-autohide';

/** Below this width the tab bar is the account navigation (see AccountTabBar.module.css). */
export const ACCOUNT_TAB_BAR_MEDIA_QUERY = '(max-width: 63.99rem)' as const;
/** Attribute set on the bar while it is translated out of view. */
export const ACCOUNT_TAB_BAR_HIDDEN_ATTR = 'data-tab-bar-hidden' as const;
/** Root custom property: the bottom room the bar takes right now, in px. */
export const ACCOUNT_TAB_BAR_OFFSET_VAR = '--account-tab-bar-offset' as const;

/** Input of {@link resolveTabBarOffset}. */
export interface ResolveTabBarOffsetInput {
    readonly isMobile: boolean;
    readonly hidden: boolean;
    readonly measuredHeight: number;
}

/** Output of {@link resolveTabBarOffset}. */
export interface ResolveTabBarOffsetResult {
    readonly offsetPx: number;
}

/**
 * The room the bar takes at the bottom: its rounded-up height while shown on a
 * mobile viewport, zero otherwise. Rounding up leaves no sliver of a stacked
 * bar under it.
 */
export function resolveTabBarOffset({
    isMobile,
    hidden,
    measuredHeight
}: ResolveTabBarOffsetInput): ResolveTabBarOffsetResult {
    if (!isMobile || hidden) return { offsetPx: 0 };
    return { offsetPx: Math.ceil(Math.max(0, measuredHeight)) };
}

/** Dependencies of {@link initAccountTabBarAutoHide}. */
export interface InitAccountTabBarAutoHideOptions {
    readonly bar: HTMLElement;
    readonly win: Window;
    readonly matchMedia: (query: string) => MediaQueryList;
}

/** Cleanup handle returned by {@link initAccountTabBarAutoHide}. */
export interface AccountTabBarAutoHideCleanup {
    readonly cleanup: () => void;
}

/**
 * Attaches passive, frame-batched scroll handling to the bar and keeps the
 * root offset in step with its size and visibility.
 */
export function initAccountTabBarAutoHide({
    bar,
    win,
    matchMedia
}: InitAccountTabBarAutoHideOptions): AccountTabBarAutoHideCleanup {
    const root = win.document.documentElement;
    const media = matchMedia(ACCOUNT_TAB_BAR_MEDIA_QUERY);
    const requestFrame =
        typeof win.requestAnimationFrame === 'function'
            ? win.requestAnimationFrame.bind(win)
            : null;
    const cancelFrame =
        typeof win.cancelAnimationFrame === 'function' ? win.cancelAnimationFrame.bind(win) : null;
    let previousY = win.scrollY;
    let frameId: number | null = null;
    let isHidden = false;
    let cleanedUp = false;

    const publish = (): void => {
        const { offsetPx } = resolveTabBarOffset({
            isMobile: media.matches,
            hidden: isHidden,
            measuredHeight: bar.getBoundingClientRect().height
        });
        root.style.setProperty(ACCOUNT_TAB_BAR_OFFSET_VAR, `${offsetPx}px`);
    };

    const setHidden = (hidden: boolean): void => {
        isHidden = hidden;
        bar.toggleAttribute(ACCOUNT_TAB_BAR_HIDDEN_ATTR, hidden);
        publish();
    };

    const update = (): void => {
        frameId = null;
        if (cleanedUp || !media.matches) return;
        const currentY = win.scrollY;
        const { hidden } = resolveDockHidden({
            isHidden,
            previousY,
            currentY,
            viewportHeight: win.innerHeight,
            documentHeight: root.scrollHeight,
            hasFocusWithin: bar.contains(win.document.activeElement),
            isPinned: false
        });
        previousY = currentY;
        if (hidden !== isHidden) setHidden(hidden);
    };

    const onScroll = (): void => {
        if (cleanedUp || !media.matches || frameId !== null || !requestFrame) return;
        frameId = requestFrame(update);
    };

    const reveal = (): void => {
        if (isHidden) setHidden(false);
    };

    const onMediaChange = (): void => {
        previousY = win.scrollY;
        if (isHidden) setHidden(false);
        else publish();
    };

    const resizeObserver =
        typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(publish);
    resizeObserver?.observe(bar);
    win.addEventListener('scroll', onScroll, { passive: true });
    bar.addEventListener('focusin', reveal);
    media.addEventListener('change', onMediaChange);
    publish();

    return {
        cleanup: () => {
            cleanedUp = true;
            win.removeEventListener('scroll', onScroll);
            bar.removeEventListener('focusin', reveal);
            media.removeEventListener('change', onMediaChange);
            resizeObserver?.disconnect();
            if (frameId !== null) cancelFrame?.(frameId);
            frameId = null;
            bar.removeAttribute(ACCOUNT_TAB_BAR_HIDDEN_ATTR);
            root.style.removeProperty(ACCOUNT_TAB_BAR_OFFSET_VAR);
        }
    };
}
