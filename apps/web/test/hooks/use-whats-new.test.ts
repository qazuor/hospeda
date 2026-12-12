import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearWhatsNewCache, useWhatsNew } from '@/hooks/use-whats-new';

function jsonResponse(data: unknown, status = 200): Response {
    return new Response(JSON.stringify(data), {
        status,
        headers: { 'Content-Type': 'application/json' }
    });
}

describe('useWhatsNew', () => {
    beforeEach(() => {
        clearWhatsNewCache();
        vi.stubGlobal('fetch', vi.fn());
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('parses items from body.data.items (not body.data as array)', async () => {
        const items = [
            {
                id: 'e1',
                title: 'First',
                body: 'Hello',
                publishedAt: '2026-01-01T00:00:00Z',
                highlight: true,
                seen: false
            },
            {
                id: 'e2',
                title: 'Second',
                body: 'World',
                publishedAt: '2026-01-02T00:00:00Z',
                highlight: false,
                seen: true
            }
        ];
        vi.mocked(fetch).mockResolvedValue(jsonResponse({ data: { items, unseenCount: 1 } }));

        const { result } = renderHook(() => useWhatsNew());

        await act(async () => {
            await new Promise((r) => setTimeout(r, 10));
        });

        expect(result.current.items).toHaveLength(2);
        expect(result.current.items[0].id).toBe('e1');
        expect(result.current.unseenCount).toBe(1);
    });

    it('sends { ids: [...] } in markSeen request body (not entryIds)', async () => {
        const items = [
            {
                id: 'e1',
                title: 'First',
                body: 'Hello',
                publishedAt: '2026-01-01T00:00:00Z',
                highlight: true,
                seen: false
            }
        ];
        vi.mocked(fetch)
            .mockResolvedValueOnce(jsonResponse({ data: { items, unseenCount: 1 } }))
            .mockResolvedValueOnce(jsonResponse({ success: true }));

        const { result } = renderHook(() => useWhatsNew());

        await act(async () => {
            await new Promise((r) => setTimeout(r, 10));
        });

        act(() => {
            result.current.markSeen(['e1']);
        });

        await act(async () => {
            await new Promise((r) => setTimeout(r, 10));
        });

        const patchCall = vi
            .mocked(fetch)
            .mock.calls.find(
                (call) => typeof call[0] === 'string' && call[0].includes('whats-new-seen')
            );
        expect(patchCall).toBeDefined();
        const body = JSON.parse((patchCall?.[1] as RequestInit).body as string);
        expect(body).toEqual({ ids: ['e1'] });
        expect(body).not.toHaveProperty('entryIds');
    });

    it('splits markSeen into PATCHes of at most 50 ids (API cap)', async () => {
        const items = Array.from({ length: 120 }, (_, i) => ({
            id: `e${i}`,
            title: `T${i}`,
            body: 'b',
            publishedAt: '2026-01-01T00:00:00Z',
            highlight: false,
            seen: false
        }));
        vi.mocked(fetch)
            .mockResolvedValueOnce(jsonResponse({ data: { items, unseenCount: 120 } }))
            .mockResolvedValue(jsonResponse({ success: true }));

        const { result } = renderHook(() => useWhatsNew());
        await act(async () => {
            await new Promise((r) => setTimeout(r, 10));
        });

        act(() => {
            result.current.markSeen(items.map((item) => item.id));
        });

        const patches = vi
            .mocked(fetch)
            .mock.calls.filter(
                (call) => typeof call[0] === 'string' && call[0].includes('whats-new-seen')
            )
            .map((call) => JSON.parse((call[1] as RequestInit).body as string).ids as string[]);
        expect(patches.map((ids) => ids.length)).toEqual([50, 50, 20]);
        expect(patches.flat()).toEqual(items.map((item) => item.id));
    });

    it('handles empty items array gracefully', async () => {
        vi.mocked(fetch).mockResolvedValue(jsonResponse({ data: { items: [], unseenCount: 0 } }));

        const { result } = renderHook(() => useWhatsNew());

        await act(async () => {
            await new Promise((r) => setTimeout(r, 10));
        });

        expect(result.current.items).toHaveLength(0);
        expect(result.current.unseenCount).toBe(0);
        expect(result.current.isLoading).toBe(false);
    });

    // HOS-964 follow-up (2026-09-07 smoke finding): the API resolves locale
    // from `?locale=`, which only this hook can supply correctly for the web
    // app (the server has no reliable way to know which `/xx/` page asked).
    it('sends the page locale as a ?locale= query param (HOS-964 follow-up)', async () => {
        vi.stubGlobal('location', { ...window.location, pathname: '/pt/mi-cuenta/' });
        vi.mocked(fetch).mockResolvedValue(jsonResponse({ data: { items: [], unseenCount: 0 } }));

        renderHook(() => useWhatsNew());

        await act(async () => {
            await new Promise((r) => setTimeout(r, 10));
        });

        const getCall = vi.mocked(fetch).mock.calls[0];
        const requestedUrl = new URL(String(getCall?.[0]));
        expect(requestedUrl.searchParams.get('locale')).toBe('pt');
    });

    it('omits ?locale= when the current path has no valid locale segment', async () => {
        vi.stubGlobal('location', { ...window.location, pathname: '/' });
        vi.mocked(fetch).mockResolvedValue(jsonResponse({ data: { items: [], unseenCount: 0 } }));

        renderHook(() => useWhatsNew());

        await act(async () => {
            await new Promise((r) => setTimeout(r, 10));
        });

        const getCall = vi.mocked(fetch).mock.calls[0];
        const requestedUrl = new URL(String(getCall?.[0]));
        expect(requestedUrl.searchParams.has('locale')).toBe(false);
    });

    it('computes unseenCount from items where seen is false', async () => {
        const items = [
            {
                id: 'e1',
                title: 'A',
                body: 'a',
                publishedAt: '2026-01-01T00:00:00Z',
                highlight: false,
                seen: true
            },
            {
                id: 'e2',
                title: 'B',
                body: 'b',
                publishedAt: '2026-01-02T00:00:00Z',
                highlight: false,
                seen: false
            },
            {
                id: 'e3',
                title: 'C',
                body: 'c',
                publishedAt: '2026-01-03T00:00:00Z',
                highlight: false,
                seen: false
            }
        ];
        vi.mocked(fetch).mockResolvedValue(jsonResponse({ data: { items, unseenCount: 2 } }));

        const { result } = renderHook(() => useWhatsNew());

        await act(async () => {
            await new Promise((r) => setTimeout(r, 10));
        });

        expect(result.current.unseenCount).toBe(2);
    });
    it('renders the server-shaped first frame even when the module cache is warm (HOS-2452)', async () => {
        // Arrange: a first island fills the shared cache.
        const items = [
            {
                id: 'e1',
                title: 'First',
                body: 'Hello',
                publishedAt: '2026-01-01T00:00:00Z',
                highlight: false,
                seen: true
            }
        ];
        vi.mocked(fetch).mockResolvedValue(jsonResponse({ data: { items, unseenCount: 0 } }));
        const first = renderHook(() => useWhatsNew());
        await act(async () => {
            await new Promise((r) => setTimeout(r, 10));
        });
        expect(first.result.current.items).toHaveLength(1);

        // Act: a second island hydrates; record every render it produces.
        const frames: Array<{ count: number; loading: boolean }> = [];
        const second = renderHook(() => {
            const value = useWhatsNew();
            frames.push({ count: value.items.length, loading: value.isLoading });
            return value;
        });

        // Assert: the first frame matches the SSR HTML (no cache on the server),
        // otherwise React throws hydration error #418. It then adopts the cache.
        expect(frames[0]).toEqual({ count: 0, loading: true });
        expect(second.result.current.items).toHaveLength(1);
        expect(second.result.current.isLoading).toBe(false);
    });
});
