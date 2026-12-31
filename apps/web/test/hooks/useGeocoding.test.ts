/**
 * @file useGeocoding.test.ts
 * @description Tests for useGeocodingSearch and useGeocodingReverse hooks.
 *
 * Uses mocked fetch to verify debounce behavior, error handling,
 * and suggestion updates without hitting the real API.
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGeocodingReverse, useGeocodingSearch } from '../../src/hooks/useGeocoding';

// ---------------------------------------------------------------------------
// Mock fetch
// ---------------------------------------------------------------------------
const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function mockFetchSuccess(data: unknown) {
    mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => data
    });
}

function mockFetchError(status: number) {
    mockFetch.mockResolvedValueOnce({
        ok: false,
        status,
        json: async () => ({ error: { message: 'Failed' } })
    });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
describe('useGeocodingSearch', () => {
    beforeEach(() => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        mockFetch.mockReset();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('should not fetch for queries shorter than 3 chars', async () => {
        const { result } = renderHook(() => useGeocodingSearch({ query: 'Be' }));

        await act(async () => {
            vi.advanceTimersByTime(500);
        });

        expect(result.current.suggestions).toHaveLength(0);
        expect(result.current.isLoading).toBe(false);
        expect(mockFetch).not.toHaveBeenCalled();
    });

    it('should fetch suggestions after debounce', async () => {
        mockFetchSuccess({
            suggestions: [{ label: 'Av. Belgrano 123', lat: -32.48, lng: -58.23 }]
        });

        const { result } = renderHook(() => useGeocodingSearch({ query: 'Belgrano' }));

        expect(mockFetch).not.toHaveBeenCalled();

        await act(async () => {
            vi.advanceTimersByTime(350);
        });

        await waitFor(() => {
            expect(mockFetch).toHaveBeenCalledTimes(1);
        });

        await waitFor(() => {
            expect(result.current.suggestions).toHaveLength(1);
            expect(result.current.suggestions[0].label).toBe('Av. Belgrano 123');
            expect(result.current.searchedQuery).toBe('Belgrano');
        });
    });

    it('reports the searched query when the search comes back empty (HOS-2203)', async () => {
        mockFetchSuccess({ suggestions: [] });

        const { result } = renderHook(() => useGeocodingSearch({ query: ' zzqxwv 99999 ' }));

        expect(result.current.searchedQuery).toBeNull();

        await act(async () => {
            vi.advanceTimersByTime(350);
        });

        await waitFor(() => {
            expect(result.current.searchedQuery).toBe('zzqxwv 99999');
        });
        expect(result.current.suggestions).toHaveLength(0);
        expect(result.current.error).toBeNull();
    });

    it('should handle fetch errors gracefully', async () => {
        mockFetchError(500);

        const { result } = renderHook(() => useGeocodingSearch({ query: 'Belgrano' }));

        await act(async () => {
            vi.advanceTimersByTime(350);
        });

        await waitFor(() => {
            expect(result.current.error).toBeTruthy();
            expect(result.current.suggestions).toHaveLength(0);
        });
        // A failure is never reported as "searched and found nothing".
        expect(result.current.searchedQuery).toBeNull();
    });
});

describe('useGeocodingReverse', () => {
    beforeEach(() => {
        mockFetch.mockReset();
    });

    it('should not fetch when lat/lng are null', () => {
        renderHook(() => useGeocodingReverse({ lat: null, lng: null }));

        expect(mockFetch).not.toHaveBeenCalled();
    });

    it('should fetch reverse geocode for valid coordinates', async () => {
        mockFetchSuccess({
            suggestion: {
                label: 'Av. Belgrano, CdU',
                lat: -32.48,
                lng: -58.23,
                street: 'Av. Belgrano'
            }
        });

        const { result } = renderHook(() => useGeocodingReverse({ lat: -32.4825, lng: -58.2372 }));

        await waitFor(() => {
            expect(mockFetch).toHaveBeenCalledTimes(1);
        });

        await waitFor(() => {
            expect(result.current.suggestion).not.toBeNull();
            expect(result.current.suggestion?.label).toBe('Av. Belgrano, CdU');
        });
    });

    it('should handle fetch errors gracefully', async () => {
        mockFetchError(500);

        const { result } = renderHook(() => useGeocodingReverse({ lat: -32.4825, lng: -58.2372 }));

        await waitFor(() => {
            expect(result.current.error).toBeTruthy();
            expect(result.current.suggestion).toBeNull();
        });
    });
});

// ---------------------------------------------------------------------------
// Stale answers (HOS-2203): only an answer for the current text is exposed
// ---------------------------------------------------------------------------
function deferredFetch() {
    let resolve: (value: unknown) => void = () => {};
    mockFetch.mockImplementationOnce(
        () =>
            new Promise((r) => {
                resolve = r;
            })
    );
    return {
        succeed: (data: unknown) => resolve({ ok: true, json: async () => data }),
        fail: (status: number) => resolve({ ok: false, status, json: async () => ({}) })
    };
}

describe('useGeocodingSearch stale answers', () => {
    beforeEach(() => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        mockFetch.mockReset();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('ignores a late success for text the user already cleared below the minimum', async () => {
        const pending = deferredFetch();
        const { result, rerender } = renderHook(({ query }) => useGeocodingSearch({ query }), {
            initialProps: { query: 'Mitre 100' }
        });
        await act(async () => {
            vi.advanceTimersByTime(350);
        });
        await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));

        rerender({ query: 'Mi' });
        await act(async () => {
            pending.succeed({ suggestions: [{ label: 'Mitre 100', lat: -32, lng: -58 }] });
        });

        expect(result.current.suggestions).toHaveLength(0);
        expect(result.current.searchedQuery).toBeNull();
    });

    it('ignores a late failure for text the user already replaced', async () => {
        const pending = deferredFetch();
        const { result, rerender } = renderHook(({ query }) => useGeocodingSearch({ query }), {
            initialProps: { query: 'Mitre 100' }
        });
        await act(async () => {
            vi.advanceTimersByTime(350);
        });
        await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));

        rerender({ query: 'Mitre 200' });
        await act(async () => {
            pending.fail(503);
        });

        expect(result.current.error).toBeNull();
    });

    it('stops exposing the previous suggestions as soon as the text changes', async () => {
        mockFetchSuccess({ suggestions: [{ label: 'Av. Belgrano 123', lat: -32, lng: -58 }] });
        const { result, rerender } = renderHook(({ query }) => useGeocodingSearch({ query }), {
            initialProps: { query: 'Belgrano' }
        });
        await act(async () => {
            vi.advanceTimersByTime(350);
        });
        await waitFor(() => expect(result.current.suggestions).toHaveLength(1));

        rerender({ query: 'Belgrano 9' });

        // Not selectable for the new text before its own search answers.
        expect(result.current.suggestions).toHaveLength(0);
    });
});

describe('useGeocodingReverse with sub-metre pin moves', () => {
    beforeEach(() => {
        mockFetch.mockReset();
    });

    it('keeps the pending lookup when the pin moves within the same rounded point', async () => {
        const pending = deferredFetch();
        const { result, rerender } = renderHook(
            ({ lat, lng }) => useGeocodingReverse({ lat, lng }),
            {
                initialProps: { lat: -32.4851581, lng: -58.231888 }
            }
        );
        await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));

        rerender({ lat: -32.4851582, lng: -58.2318881 });
        await act(async () => {
            pending.succeed({ suggestion: { label: 'San Martín 700', lat: -32.48, lng: -58.23 } });
        });

        await waitFor(() => expect(result.current.suggestion?.label).toBe('San Martín 700'));
        expect(mockFetch).toHaveBeenCalledTimes(1);
    });
});
