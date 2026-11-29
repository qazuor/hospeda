import type { AiUsageResponse } from '@repo/schemas';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAiUsage } from '@/hooks/use-ai-usage';

const { getMine } = vi.hoisted(() => ({ getMine: vi.fn() }));
vi.mock('@/lib/api/endpoints-protected-ai-usage', () => ({ aiUsageApi: { getMine } }));

const usage = (used: number): AiUsageResponse => ({
    period: {
        startsAt: '2026-11-01T03:00:00.000Z',
        resetsAt: '2026-12-01T03:00:00.000Z',
        timeZone: 'America/Argentina/Buenos_Aires'
    },
    tourist: {
        chat: { kind: 'metered', used, limit: 10, remaining: 10 - used },
        search: { kind: 'unlimited', used: 0 }
    }
});

describe('useAiUsage', () => {
    beforeEach(() => vi.clearAllMocks());

    it('should not fetch while disabled', () => {
        // Arrange + Act
        const { result } = renderHook(() => useAiUsage({ scope: 'tourist', enabled: false }));

        // Assert
        expect(result.current.status).toBe('idle');
        expect(getMine).not.toHaveBeenCalled();
    });

    it('should become ready with the data after a successful read', async () => {
        // Arrange
        getMine.mockResolvedValue({ ok: true, data: usage(3) });

        // Act
        const { result } = renderHook(() => useAiUsage({ scope: 'tourist', enabled: true }));

        // Assert
        await waitFor(() => expect(result.current.status).toBe('ready'));
        expect(result.current.data?.tourist?.chat).toMatchObject({ used: 3 });
        expect(getMine).toHaveBeenCalledTimes(1);
        expect(getMine).toHaveBeenCalledWith({ scope: 'tourist' });
    });

    it.each([
        [
            'an API failure',
            () => getMine.mockResolvedValue({ ok: false, error: { status: 500, message: 'x' } })
        ],
        ['a network throw', () => getMine.mockRejectedValue(new Error('offline'))]
    ])('should end in error on %s without throwing', async (_name, arrange) => {
        // Arrange
        arrange();

        // Act
        const { result } = renderHook(() => useAiUsage({ scope: 'tourist', enabled: true }));

        // Assert
        await waitFor(() => expect(result.current.status).toBe('error'));
        expect(result.current.data).toBeUndefined();
    });

    it('should refetch on refresh and expose the new balance', async () => {
        // Arrange
        getMine.mockResolvedValueOnce({ ok: true, data: usage(3) });
        const { result } = renderHook(() => useAiUsage({ scope: 'tourist', enabled: true }));
        await waitFor(() => expect(result.current.status).toBe('ready'));
        getMine.mockResolvedValueOnce({ ok: true, data: usage(4) });

        // Act
        act(() => result.current.refresh());

        // Assert
        await waitFor(() => expect(result.current.data?.tourist?.chat).toMatchObject({ used: 4 }));
        expect(getMine).toHaveBeenCalledTimes(2);
    });

    it('should ignore an answer that lands after unmount', async () => {
        // Arrange
        let resolve: (value: unknown) => void = () => undefined;
        getMine.mockReturnValue(
            new Promise((r) => {
                resolve = r;
            })
        );
        const { result, unmount } = renderHook(() =>
            useAiUsage({ scope: 'tourist', enabled: true })
        );
        unmount();

        // Act
        await act(async () => resolve({ ok: true, data: usage(1) }));

        // Assert
        expect(result.current.data).toBeUndefined();
    });

    describe('refetch at the monthly reset', () => {
        const RESETS_AT = Date.parse('2026-12-01T03:00:00.000Z');

        beforeEach(() => {
            vi.useFakeTimers();
            vi.setSystemTime(RESETS_AT - 60_000);
        });
        afterEach(() => vi.useRealTimers());

        it('should refetch once resetsAt passes and show the new period', async () => {
            // Arrange
            const next = usage(0);
            getMine.mockResolvedValueOnce({ ok: true, data: usage(10) }).mockResolvedValue({
                ok: true,
                data: { ...next, period: { ...next.period, resetsAt: '2027-01-01T03:00:00.000Z' } }
            });
            const { result } = renderHook(() => useAiUsage({ scope: 'tourist', enabled: true }));
            await act(async () => {
                await vi.advanceTimersByTimeAsync(0);
            });
            expect(result.current.status).toBe('ready');
            expect(getMine).toHaveBeenCalledTimes(1);

            // Act: before the reset nothing happens, after it a background read runs.
            await act(async () => {
                await vi.advanceTimersByTimeAsync(59_000);
            });
            expect(getMine).toHaveBeenCalledTimes(1);
            await act(async () => {
                await vi.advanceTimersByTimeAsync(2_000);
            });

            // Assert
            expect(getMine).toHaveBeenCalledTimes(2);
            expect(result.current.data?.tourist?.chat).toMatchObject({ used: 0 });
        });

        it('should re-arm instead of overflowing when the reset is beyond the timer cap', async () => {
            // Arrange: 40 days away, over the 2^31-1 ms (~24.8 days) limit.
            vi.setSystemTime(RESETS_AT - 40 * 24 * 3_600_000);
            getMine.mockResolvedValue({ ok: true, data: usage(1) });
            renderHook(() => useAiUsage({ scope: 'tourist', enabled: true }));
            await act(async () => {
                await vi.advanceTimersByTimeAsync(0);
            });

            // Act + Assert: crossing the cap alone does not refetch.
            await act(async () => {
                await vi.advanceTimersByTimeAsync(2_147_483_647 + 1_000);
            });
            expect(getMine).toHaveBeenCalledTimes(1);
            await act(async () => {
                await vi.advanceTimersByTimeAsync(16 * 24 * 3_600_000);
            });
            expect(getMine.mock.calls.length).toBeGreaterThan(1);
        });

        it('should clear the timer on unmount', async () => {
            // Arrange
            getMine.mockResolvedValue({ ok: true, data: usage(1) });
            const { unmount } = renderHook(() => useAiUsage({ scope: 'tourist', enabled: true }));
            await act(async () => {
                await vi.advanceTimersByTimeAsync(0);
            });

            // Act
            unmount();
            await act(async () => {
                await vi.advanceTimersByTimeAsync(120_000);
            });

            // Assert
            expect(getMine).toHaveBeenCalledTimes(1);
        });

        it('should refetch when the tab becomes visible after the reset', async () => {
            // Arrange
            getMine.mockResolvedValue({ ok: true, data: usage(1) });
            renderHook(() => useAiUsage({ scope: 'tourist', enabled: true }));
            await act(async () => {
                await vi.advanceTimersByTimeAsync(0);
            });
            vi.setSystemTime(RESETS_AT + 5_000);

            // Act
            await act(async () => {
                document.dispatchEvent(new Event('visibilitychange'));
                await vi.advanceTimersByTimeAsync(0);
            });

            // Assert
            expect(getMine).toHaveBeenCalledTimes(2);
        });
    });
});
