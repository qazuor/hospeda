/**
 * @file use-pending-items.test.tsx
 * @description HOS-2756: the shared pending-items hook. One request for many
 * islands, visited-page invalidation, the 401 path and the disabled mode.
 */

import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { usePendingItems } from '../../src/hooks/use-pending-items';
import {
    notifyPendingItemsStale,
    PENDING_ITEMS_CACHE_KEY,
    PENDING_ITEMS_STALE_EVENT,
    writeCachedPendingItems
} from '../../src/lib/pending-items-cache';

const mocks = vi.hoisted(() => ({ get: vi.fn(), clearAuthMe: vi.fn() }));

vi.mock('../../src/lib/api/endpoints-protected', () => ({
    pendingItemsApi: { get: () => mocks.get() }
}));
vi.mock('../../src/lib/auth-cache', () => ({ clearCachedAuthMe: () => mocks.clearAuthMe() }));

const RESPONSE = {
    total: 2,
    partial: false,
    items: [
        {
            kind: 'owner_unread_messages' as const,
            count: 2,
            href: '/mi-cuenta/consultas-propietario',
            severity: 'warning' as const
        }
    ]
};

describe('usePendingItems', () => {
    beforeEach(() => {
        sessionStorage.clear();
        window.history.replaceState({}, '', '/es/');
        mocks.get.mockReset();
        mocks.clearAuthMe.mockReset();
    });

    it('makes ONE request for several islands mounting together', async () => {
        let resolve: (value: unknown) => void = () => {};
        mocks.get.mockReturnValue(new Promise((r) => (resolve = r)));

        const first = renderHook(() => usePendingItems());
        const second = renderHook(() => usePendingItems());
        resolve({ ok: true, data: RESPONSE });

        await waitFor(() => expect(first.result.current.state.status).toBe('ready'));
        await waitFor(() => expect(second.result.current.state.status).toBe('ready'));
        expect(mocks.get).toHaveBeenCalledTimes(1);
    });

    it('invalidates the snapshot when the current path is an item page', async () => {
        writeCachedPendingItems({ response: RESPONSE });
        window.history.replaceState({}, '', '/es/mi-cuenta/consultas-propietario/');
        mocks.get.mockResolvedValue({ ok: true, data: { ...RESPONSE, total: 0, items: [] } });

        const { result } = renderHook(() => usePendingItems());

        await waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(1));
        await waitFor(() =>
            expect(result.current.state).toMatchObject({ status: 'ready', total: 0 })
        );
    });

    it('reports unauthorized and clears both caches on a 401', async () => {
        mocks.get.mockResolvedValue({ ok: false, error: { status: 401, message: 'no' } });

        const { result } = renderHook(() => usePendingItems());

        await waitFor(() => expect(result.current.state.status).toBe('unauthorized'));
        expect(mocks.clearAuthMe).toHaveBeenCalled();
        expect(sessionStorage.getItem(PENDING_ITEMS_CACHE_KEY)).toBeNull();
    });

    it('marks a failed request as failed and partial', async () => {
        mocks.get.mockResolvedValue({ ok: false, error: { status: 500, message: 'boom' } });

        const { result } = renderHook(() => usePendingItems());

        await waitFor(() =>
            expect(result.current.state).toMatchObject({
                status: 'ready',
                partial: true,
                failed: true
            })
        );
    });

    it('does nothing while disabled', () => {
        const { result } = renderHook(() => usePendingItems({ enabled: false }));

        expect(result.current.state.status).toBe('loading');
        expect(mocks.get).not.toHaveBeenCalled();
    });

    describe('stale event (a mutation happened elsewhere)', () => {
        it('refetches and swaps the value in without going back to loading', async () => {
            mocks.get.mockResolvedValueOnce({ ok: true, data: RESPONSE });
            const { result } = renderHook(() => usePendingItems());
            await waitFor(() => expect(result.current.state).toMatchObject({ total: 2 }));

            const seen: string[] = [];
            let resolve: (value: unknown) => void = () => {};
            mocks.get.mockReturnValueOnce(new Promise((r) => (resolve = r)));
            act(() => notifyPendingItemsStale());
            seen.push(result.current.state.status);
            await act(async () => {
                resolve({ ok: true, data: { ...RESPONSE, total: 0, items: [] } });
            });

            await waitFor(() => expect(result.current.state).toMatchObject({ total: 0 }));
            expect(seen).toEqual(['ready']);
            expect(mocks.get).toHaveBeenCalledTimes(2);
        });

        it('makes ONE request for several mounted islands', async () => {
            mocks.get.mockResolvedValueOnce({ ok: true, data: RESPONSE });
            const first = renderHook(() => usePendingItems());
            const second = renderHook(() => usePendingItems());
            await waitFor(() => expect(first.result.current.state.status).toBe('ready'));
            await waitFor(() => expect(second.result.current.state.status).toBe('ready'));
            mocks.get.mockClear();
            mocks.get.mockResolvedValue({ ok: true, data: { ...RESPONSE, total: 0, items: [] } });

            act(() => notifyPendingItemsStale());

            await waitFor(() => expect(first.result.current.state).toMatchObject({ total: 0 }));
            await waitFor(() => expect(second.result.current.state).toMatchObject({ total: 0 }));
            expect(mocks.get).toHaveBeenCalledTimes(1);
        });

        it('keeps the previous value when the refresh fails', async () => {
            mocks.get.mockResolvedValueOnce({ ok: true, data: RESPONSE });
            const { result } = renderHook(() => usePendingItems());
            await waitFor(() => expect(result.current.state).toMatchObject({ total: 2 }));
            mocks.get.mockResolvedValueOnce({ ok: false, error: { status: 500, message: 'boom' } });

            act(() => notifyPendingItemsStale());
            await waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(2));

            expect(result.current.state).toMatchObject({
                status: 'ready',
                total: 2,
                failed: false
            });
        });

        it('stops listening after unmount and while disabled', async () => {
            mocks.get.mockResolvedValue({ ok: true, data: RESPONSE });
            const { unmount } = renderHook(() => usePendingItems());
            renderHook(() => usePendingItems({ enabled: false }));
            await waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(1));
            unmount();
            mocks.get.mockClear();

            act(() => {
                window.dispatchEvent(new Event(PENDING_ITEMS_STALE_EVENT));
            });

            expect(mocks.get).not.toHaveBeenCalled();
        });
    });
});
