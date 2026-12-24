/**
 * @file act-as-state.ts
 * @description Browser state of a stay inside a customer's account (HOS-354 §8).
 *
 * The session cookie is shared by every tab, but the `/auth/me` snapshot is per tab. A
 * marker in `localStorage` changes each time this browser enters or leaves an account, so
 * another tab can tell that the page it shows belongs to the previous one and reload.
 *
 * Kept free of other imports: it ships with every page through `ActAsBar`.
 */

import { clearCachedAuthMe, readCachedAuthMe } from '@/lib/auth-cache';

/** `localStorage`: when this browser last entered or left an account. */
export const ACT_AS_MARKER_KEY = 'hospeda:act-as-changed';
/** `sessionStorage`: the marker this tab already took into account. */
export const ACT_AS_SEEN_KEY = 'hospeda:act-as-seen';
/** `<html>` attribute present while the page belongs to a customer's account. */
export const ACT_AS_ATTRIBUTE = 'data-acting-as';

/** Whether the current page is shown from inside a customer's account. */
export function isActingAsPage(): boolean {
    return (
        typeof document !== 'undefined' && document.documentElement.hasAttribute(ACT_AS_ATTRIBUTE)
    );
}

/** Tells the other tabs that the account of this browser changed. This tab already knows. */
export function announceAccountChange(): void {
    try {
        const marker = String(Date.now());
        localStorage.setItem(ACT_AS_MARKER_KEY, marker);
        sessionStorage.setItem(ACT_AS_SEEN_KEY, marker);
    } catch {
        // Storage unavailable: the other tabs find out on their next request.
    }
}

/**
 * Whether this tab still holds the previous account. When it does, the snapshot is dropped
 * and the caller must reload.
 *
 * @param input.pageWasOpen - The page was rendered before this check (the tab regained
 *   focus). On a fresh render only a leftover snapshot can be stale.
 */
export function detectStaleAccount({ pageWasOpen }: { readonly pageWasOpen: boolean }): boolean {
    try {
        const marker = localStorage.getItem(ACT_AS_MARKER_KEY);
        const seen = sessionStorage.getItem(ACT_AS_SEEN_KEY);
        if (marker === null || marker === seen) return false;
        sessionStorage.setItem(ACT_AS_SEEN_KEY, marker);
        const stale = pageWasOpen || readCachedAuthMe() !== null;
        if (stale) clearCachedAuthMe();
        return stale;
    } catch {
        return false;
    }
}
