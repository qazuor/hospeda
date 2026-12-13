/**
 * @file use-pending-items.ts
 * @description Reads the signed-in user's pending items for the account islands
 * (HOS-2756): the Inicio tab badge and the «Para atender» block. It shares the
 * 60 s sessionStorage snapshot with the Menú, so a page view inside the TTL
 * costs no request, and there is NO polling.
 *
 * A successful mutation anywhere in the web app (`lib/api/client.ts`) drops the
 * snapshot and fires `PENDING_ITEMS_STALE_EVENT`; every mounted reader then
 * refetches bypassing the snapshot and swaps the new value in WITHOUT going back
 * to `loading`, so a badge never flashes while it catches up. Concurrent readers
 * share one request through `inFlight`.
 *
 * Callers sit inside `/mi-cuenta`, where the session is already guaranteed by
 * the middleware, so there is no auth hint to wait for. A 401 (the session ended
 * elsewhere) clears the caches and reports `unauthorized`.
 *
 * @module hooks/use-pending-items
 */

import type { PendingItemsResponse } from '@repo/schemas';
import { useCallback, useEffect, useState } from 'react';
import { pendingItemsApi } from '@/lib/api/endpoints-protected';
import { clearCachedAuthMe } from '@/lib/auth-cache';
import {
    clearCachedPendingItems,
    clearPendingItemsWhenVisited,
    PENDING_ITEMS_STALE_EVENT,
    readCachedPendingItems,
    writeCachedPendingItems
} from '@/lib/pending-items-cache';

/** The request shared by every island that mounts in the same page view. */
let inFlight: ReturnType<typeof pendingItemsApi.get> | null = null;

/**
 * True while `inFlight` was started AFTER a mutation. A request already running
 * when the mutation landed may have read the old value, so it cannot be reused
 * for a refresh; one started after can, which keeps N islands to one request.
 */
let inFlightIsPostMutation = false;

/**
 * Asks the API once for all concurrent callers (the badge and the block mount
 * together). A retry passes `force` so a hung earlier request cannot block it;
 * a refresh after a mutation passes `afterMutation` so it never adopts a request
 * that began before the change.
 */
function fetchPendingItems({
    force,
    afterMutation = false
}: {
    readonly force: boolean;
    readonly afterMutation?: boolean;
}): ReturnType<typeof pendingItemsApi.get> {
    if (inFlight && !force && !(afterMutation && !inFlightIsPostMutation)) return inFlight;
    inFlightIsPostMutation = afterMutation;
    const request: ReturnType<typeof pendingItemsApi.get> = pendingItemsApi.get().finally(() => {
        if (inFlight === request) {
            inFlight = null;
            inFlightIsPostMutation = false;
        }
    });
    inFlight = request;
    return request;
}

/**
 * Reads the API's answer into a hook state. A 401 also drops both caches.
 */
function resolveState({
    result
}: {
    readonly result: Awaited<ReturnType<typeof pendingItemsApi.get>>;
}): PendingItemsState {
    if (result.ok) {
        writeCachedPendingItems({ response: result.data });
        return {
            status: 'ready',
            total: result.data.total,
            items: result.data.items,
            partial: result.data.partial,
            failed: false
        };
    }
    if (result.error.status === 401) {
        clearCachedPendingItems();
        clearCachedAuthMe();
        return { status: 'unauthorized' };
    }
    // A failed read is never shown as «all clear»: report it as partial.
    return { status: 'ready', total: 0, items: [], partial: true, failed: true };
}

/** What the hook knows. */
export type PendingItemsState =
    | { readonly status: 'loading' }
    | { readonly status: 'unauthorized' }
    | {
          readonly status: 'ready';
          readonly total: number;
          readonly items: PendingItemsResponse['items'];
          /** True when the API could not check every source, or the request failed. */
          readonly partial: boolean;
          /** True only when the request itself failed (not when the API answered partially). */
          readonly failed: boolean;
      };

/** What {@link usePendingItems} returns. */
export interface UsePendingItemsResult {
    readonly state: PendingItemsState;
    /** Drops the cache and asks the API again. */
    readonly retry: () => void;
}

/** Options of {@link usePendingItems}. */
export interface UsePendingItemsOptions {
    /**
     * When `false` the hook neither reads the cache nor calls the API and stays
     * `loading` (the Menú uses it until it knows the visitor is signed in).
     * Defaults to `true`.
     */
    readonly enabled?: boolean;
}

/**
 * Loads the pending items, cache first. Visiting an item's page invalidates the
 * snapshot before it is read, so every island shows fresh data there.
 *
 * @param options - See {@link UsePendingItemsOptions}.
 * @returns The state and a `retry` function.
 */
export function usePendingItems({
    enabled = true
}: UsePendingItemsOptions = {}): UsePendingItemsResult {
    const [state, setState] = useState<PendingItemsState>({ status: 'loading' });
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        if (!enabled) {
            setState({ status: 'loading' });
            return;
        }
        let cancelled = false;
        if (attempt === 0) clearPendingItemsWhenVisited({ pathname: window.location.pathname });
        const cached = attempt === 0 ? readCachedPendingItems() : null;
        if (cached) {
            setState({
                status: 'ready',
                total: cached.total,
                items: cached.items,
                partial: cached.partial,
                failed: false
            });
            return;
        }
        setState({ status: 'loading' });
        const load = async () => {
            const result = await fetchPendingItems({ force: attempt > 0 });
            if (cancelled) return;
            setState(resolveState({ result }));
        };
        void load();
        return () => {
            cancelled = true;
        };
    }, [attempt, enabled]);

    // A mutation elsewhere made the snapshot stale: refetch, keeping the previous
    // state on screen until the answer lands. A failed refresh keeps it too (the
    // value is stale, not wrong enough to turn into an error banner).
    useEffect(() => {
        if (!enabled) return;
        let cancelled = false;
        const refresh = async () => {
            clearCachedPendingItems();
            const result = await fetchPendingItems({ force: false, afterMutation: true });
            if (cancelled) return;
            if (!result.ok && result.error.status !== 401) return;
            setState(resolveState({ result }));
        };
        const onStale = () => {
            void refresh();
        };
        window.addEventListener(PENDING_ITEMS_STALE_EVENT, onStale);
        return () => {
            cancelled = true;
            window.removeEventListener(PENDING_ITEMS_STALE_EVENT, onStale);
        };
    }, [enabled]);

    const retry = useCallback(() => {
        clearCachedPendingItems();
        setAttempt((value) => value + 1);
    }, []);

    return { state, retry };
}
