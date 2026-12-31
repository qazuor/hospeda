/**
 * The flag hook of the panel (HOS-3696, AC-F3-6.10), over the real `fetchApi`: only
 * the network is fake, so the envelope and the schema are exercised too.
 */
import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useFeatureFlag } from '@/hooks/useFeatureFlag';
import { adminFetch } from '@/lib/api/admin-fetch';

vi.mock('@/lib/api/admin-fetch', () => ({ adminFetch: vi.fn() }));

const fetchMock = vi.mocked(adminFetch);

/** Answers every request with this body from now on. */
const answer = (body: unknown, status = 200) =>
    fetchMock.mockImplementation(async () => new Response(JSON.stringify(body), { status }));

const answerFlag = (value: unknown) =>
    answer({ success: true, data: { 'feedback-widget': value } });

/** Mounts the hook with the client defaults of `__root.tsx`: no refetch on focus. */
function renderFlag() {
    const client = new QueryClient({
        defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } }
    });
    const wrapper = ({ children }: { readonly children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    return renderHook(() => useFeatureFlag({ key: 'feedback-widget' }), { wrapper });
}

describe('useFeatureFlag', () => {
    beforeEach(() => {
        fetchMock.mockReset();
        focusManager.setFocused(true);
    });

    afterEach(() => {
        vi.useRealTimers();
        focusManager.setFocused(undefined);
    });

    it('should read a flag that is off out of the envelope', async () => {
        answerFlag(false);
        const { result } = renderFlag();

        await waitFor(() => expect(result.current.isLoading).toBe(false));

        expect(result.current).toEqual({ isEnabled: false, isLoading: false, error: null });
        expect(fetchMock).toHaveBeenCalledOnce();
        expect(fetchMock.mock.calls[0]?.[0].url).toMatch(
            /\/api\/v1\/admin\/feature-flags\/evaluated$/
        );
    });

    it('should ask for nothing and use the registry value when it is not enabled', () => {
        const client = new QueryClient();
        const { result } = renderHook(
            () => useFeatureFlag({ key: 'feedback-widget', enabled: false }),
            {
                wrapper: ({ children }: { readonly children: ReactNode }) => (
                    <QueryClientProvider client={client}>{children}</QueryClientProvider>
                )
            }
        );

        expect(result.current).toEqual({ isEnabled: true, isLoading: false, error: null });
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('should use the registry value while it loads', () => {
        fetchMock.mockReturnValue(new Promise(() => {}));
        const { result } = renderFlag();

        expect(result.current).toEqual({ isEnabled: true, isLoading: true, error: null });
    });

    it.each([
        ['a value that is not a boolean', () => answerFlag('off')],
        ['an answer without envelope', () => answer({ 'feedback-widget': false })],
        ['a server error', () => answer({ success: false, error: { message: 'Down' } }, 500)]
    ])('should fall back to the registry value on %s', async (_case, arrange) => {
        arrange();
        const { result } = renderFlag();

        await waitFor(() => expect(result.current.error).not.toBeNull());

        expect(result.current.isEnabled).toBe(true);
    });

    it('should ask again when the tab gets the focus back, even within the minute', async () => {
        answerFlag(true);
        const { result } = renderFlag();
        await waitFor(() => expect(result.current.isLoading).toBe(false));
        answerFlag(false);

        act(() => {
            focusManager.setFocused(false);
            focusManager.setFocused(true);
        });

        await waitFor(() => expect(result.current.isEnabled).toBe(false));
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('should ask again after 60 seconds and not before', async () => {
        vi.useFakeTimers();
        answerFlag(true);
        const { result } = renderFlag();
        await act(() => vi.advanceTimersByTimeAsync(0));
        expect(fetchMock).toHaveBeenCalledOnce();
        answerFlag(false);

        await act(() => vi.advanceTimersByTimeAsync(59_000));
        expect(fetchMock).toHaveBeenCalledOnce();
        expect(result.current.isEnabled).toBe(true);

        await act(() => vi.advanceTimersByTimeAsync(1_500));
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(result.current.isEnabled).toBe(false);
    });
});
