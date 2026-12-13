/**
 * @file pending-items-cache.ts
 * @description Client-side sessionStorage snapshot of `GET /me/pending`
 * (HOS-2756 section 6.2), same pattern as `auth-cache.ts`.
 *
 * The Menú counter reads it before asking the API, so a page view inside the
 * TTL costs no request. There is NO polling: the snapshot catches up on the
 * next navigation after it expires or is invalidated. It is invalidated:
 * - on sign-out (`signOutAndClearClientState`, `signOutFromNavigation`);
 * - when the visitor lands on the page one of its items points to, or on a page
 *   under it (a conversation inside the inbox), so visiting makes the counter
 *   catch up (`clearPendingItemsWhenVisited`);
 * - after ANY successful mutation (POST/PUT/PATCH/DELETE) the web API client
 *   sends to a protected path (`notifyPendingItemsStale`, called from
 *   `lib/api/client.ts`). Landing on a page is not enough on its own: the page's
 *   islands refetch on mount, BEFORE the visitor acts, and re-cache the old
 *   value, so the action itself has to invalidate. The same call dispatches
 *   {@link PENDING_ITEMS_STALE_EVENT} so the islands already mounted refetch
 *   instead of waiting for the next navigation;
 * - when the API answers 401 (the session ended elsewhere).
 *
 * This module imports only `@/lib/i18n` on purpose: the API client imports it,
 * so anything heavier here would risk a cycle.
 */

import type { PendingItemsResponse } from '@repo/schemas';
import { SUPPORTED_LOCALES } from '@/lib/i18n';

/** sessionStorage key under which the pending-items snapshot is cached. */
export const PENDING_ITEMS_CACHE_KEY = 'pendingItemsSnapshot' as const;

/** Cache TTL in milliseconds (60 s, same as `authMeSnapshot`). */
export const PENDING_ITEMS_CACHE_TTL_MS = 60 * 1000;

/**
 * `window` event dispatched when a mutation may have changed the pending items.
 * Mounted readers (`usePendingItems`) refetch bypassing the snapshot.
 */
export const PENDING_ITEMS_STALE_EVENT = 'hospeda:pending-items-stale' as const;

/** The cached `/me/pending` payload plus the time it was stored. */
export interface PendingItemsSnapshot {
    readonly total: number;
    readonly items: PendingItemsResponse['items'];
    readonly partial: boolean;
    readonly cachedAt: number;
}

/**
 * Reads the snapshot if present, shaped as expected and within the TTL.
 *
 * @returns The snapshot, or `null` when absent, expired, malformed or unreadable.
 */
export function readCachedPendingItems(): PendingItemsSnapshot | null {
    try {
        const raw = sessionStorage.getItem(PENDING_ITEMS_CACHE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as PendingItemsSnapshot;
        if (typeof parsed?.cachedAt !== 'number') return null;
        if (Date.now() - parsed.cachedAt > PENDING_ITEMS_CACHE_TTL_MS) return null;
        if (typeof parsed.total !== 'number' || !Array.isArray(parsed.items)) return null;
        return parsed;
    } catch {
        return null;
    }
}

/**
 * Stores a `/me/pending` response. Silently no-ops when storage is unavailable.
 *
 * @param input - Options object.
 * @param input.response - The API payload to persist.
 */
export function writeCachedPendingItems({
    response
}: {
    readonly response: PendingItemsResponse;
}): void {
    try {
        const snapshot: PendingItemsSnapshot = {
            total: response.total,
            items: response.items,
            partial: response.partial,
            cachedAt: Date.now()
        };
        sessionStorage.setItem(PENDING_ITEMS_CACHE_KEY, JSON.stringify(snapshot));
    } catch {
        // Quota exceeded or storage unavailable: ignore.
    }
}

/** Drops the snapshot so the next reader refetches it. Never throws. */
export function clearCachedPendingItems(): void {
    try {
        sessionStorage.removeItem(PENDING_ITEMS_CACHE_KEY);
    } catch {
        // sessionStorage may throw in private mode or be unavailable: ignore.
    }
}

/**
 * Marks the pending items as stale: drops the snapshot and tells every mounted
 * reader to refetch. Call it after anything that can change what is pending.
 * Never throws; a no-op outside the browser (the snapshot and the event are
 * browser-only, so an SSR call has nothing to invalidate).
 */
export function notifyPendingItemsStale(): void {
    if (typeof window === 'undefined') return;
    clearCachedPendingItems();
    try {
        window.dispatchEvent(new Event(PENDING_ITEMS_STALE_EVENT));
    } catch {
        // Event construction unavailable: the cleared snapshot still covers the next read.
    }
}

/**
 * Normalizes a path for comparison: no locale prefix, no query or hash, no
 * trailing slash.
 */
function normalizePath({ path }: { readonly path: string }): string {
    const withoutQuery = path.split(/[?#]/)[0] ?? '';
    const segments = withoutQuery.split('/').filter(Boolean);
    if ((SUPPORTED_LOCALES as readonly string[]).includes(segments[0] ?? '')) segments.shift();
    return `/${segments.join('/')}`;
}

/**
 * Clears the snapshot when `pathname` is the page any cached item points to, or
 * a page under it (`/mi-cuenta/consultas/<id>` under the inbox). Locale prefix,
 * query string and trailing slash are ignored; a sibling that merely shares a
 * prefix (`/consultas` vs `/consultas-propietario`) does not match.
 *
 * @param input - Options object.
 * @param input.pathname - The current `location.pathname`.
 * @returns `true` when the snapshot was cleared.
 */
export function clearPendingItemsWhenVisited({ pathname }: { readonly pathname: string }): boolean {
    let raw: string | null;
    try {
        raw = sessionStorage.getItem(PENDING_ITEMS_CACHE_KEY);
    } catch {
        return false;
    }
    if (!raw) return false;
    let items: PendingItemsSnapshot['items'];
    try {
        items = (JSON.parse(raw) as PendingItemsSnapshot).items ?? [];
    } catch {
        clearCachedPendingItems();
        return true;
    }
    const current = normalizePath({ path: pathname });
    const visited = items.some((item) => {
        const target = normalizePath({ path: item.href });
        return current === target || current.startsWith(`${target}/`);
    });
    if (visited) clearCachedPendingItems();
    return visited;
}
