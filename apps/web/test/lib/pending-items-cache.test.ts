/**
 * @file pending-items-cache.test.ts
 * @description HOS-2756 section 6.2: the 60 s sessionStorage snapshot of
 * `/me/pending`, its TTL, and its invalidation when an item's page is visited.
 */

import type { PendingItemsResponse } from '@repo/schemas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    clearCachedPendingItems,
    clearPendingItemsWhenVisited,
    notifyPendingItemsStale,
    PENDING_ITEMS_CACHE_KEY,
    PENDING_ITEMS_CACHE_TTL_MS,
    PENDING_ITEMS_STALE_EVENT,
    readCachedPendingItems,
    writeCachedPendingItems
} from '../../src/lib/pending-items-cache';

const RESPONSE: PendingItemsResponse = {
    total: 3,
    partial: false,
    items: [
        {
            kind: 'owner_unread_messages',
            count: 2,
            href: '/mi-cuenta/consultas-propietario',
            severity: 'warning'
        },
        {
            kind: 'reviews_to_answer',
            count: 1,
            href: '/mi-cuenta/resenas-recibidas?filtro=sin-responder',
            severity: 'info'
        }
    ]
};

describe('pending-items-cache', () => {
    beforeEach(() => {
        sessionStorage.clear();
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-12-04T10:00:00Z'));
    });
    afterEach(() => {
        vi.useRealTimers();
    });

    describe('read/write', () => {
        it('returns what was written while fresh', () => {
            writeCachedPendingItems({ response: RESPONSE });

            const snapshot = readCachedPendingItems();

            expect(snapshot?.total).toBe(3);
            expect(snapshot?.items).toHaveLength(2);
            expect(snapshot?.partial).toBe(false);
        });

        it('is still fresh right at the TTL', () => {
            writeCachedPendingItems({ response: RESPONSE });
            vi.advanceTimersByTime(PENDING_ITEMS_CACHE_TTL_MS);

            expect(readCachedPendingItems()).not.toBeNull();
        });

        it('expires after the 60 s TTL', () => {
            writeCachedPendingItems({ response: RESPONSE });
            vi.advanceTimersByTime(PENDING_ITEMS_CACHE_TTL_MS + 1);

            expect(readCachedPendingItems()).toBeNull();
        });

        it.each([
            ['absent', null],
            ['unparsable', '{nope'],
            ['without cachedAt', '{"total":1,"items":[]}'],
            ['without items', `{"total":1,"cachedAt":${Date.now()}}`]
        ])('treats a %s entry as a miss', (_label, raw) => {
            if (raw !== null) sessionStorage.setItem(PENDING_ITEMS_CACHE_KEY, raw);

            expect(readCachedPendingItems()).toBeNull();
        });

        it('clearCachedPendingItems removes the key', () => {
            writeCachedPendingItems({ response: RESPONSE });
            clearCachedPendingItems();

            expect(sessionStorage.getItem(PENDING_ITEMS_CACHE_KEY)).toBeNull();
        });
    });

    describe('clearPendingItemsWhenVisited', () => {
        it('clears when the path equals an item href, locale prefix stripped', () => {
            writeCachedPendingItems({ response: RESPONSE });

            const cleared = clearPendingItemsWhenVisited({
                pathname: '/es/mi-cuenta/consultas-propietario/'
            });

            expect(cleared).toBe(true);
            expect(readCachedPendingItems()).toBeNull();
        });

        it('ignores the query string of the item href', () => {
            writeCachedPendingItems({ response: RESPONSE });

            expect(
                clearPendingItemsWhenVisited({ pathname: '/pt/mi-cuenta/resenas-recibidas' })
            ).toBe(true);
        });

        it('keeps the snapshot on any other page', () => {
            writeCachedPendingItems({ response: RESPONSE });

            const cleared = clearPendingItemsWhenVisited({ pathname: '/es/mi-cuenta/favoritos/' });

            expect(cleared).toBe(false);
            expect(readCachedPendingItems()).not.toBeNull();
        });

        it('does not confuse a sibling path that shares a prefix', () => {
            writeCachedPendingItems({ response: RESPONSE });

            expect(clearPendingItemsWhenVisited({ pathname: '/es/mi-cuenta/consultas/' })).toBe(
                false
            );
        });

        it('clears on a page UNDER an item href (a conversation inside the inbox)', () => {
            writeCachedPendingItems({ response: RESPONSE });

            const cleared = clearPendingItemsWhenVisited({
                pathname: '/es/mi-cuenta/consultas-propietario/abc-123/'
            });

            expect(cleared).toBe(true);
            expect(readCachedPendingItems()).toBeNull();
        });

        it('is a no-op without a snapshot', () => {
            expect(clearPendingItemsWhenVisited({ pathname: '/es/mi-cuenta/' })).toBe(false);
        });
    });

    describe('notifyPendingItemsStale', () => {
        it('drops the snapshot and dispatches the stale event', () => {
            writeCachedPendingItems({ response: RESPONSE });
            const onStale = vi.fn();
            window.addEventListener(PENDING_ITEMS_STALE_EVENT, onStale);

            notifyPendingItemsStale();

            window.removeEventListener(PENDING_ITEMS_STALE_EVENT, onStale);
            expect(readCachedPendingItems()).toBeNull();
            expect(onStale).toHaveBeenCalledTimes(1);
        });
    });
});
