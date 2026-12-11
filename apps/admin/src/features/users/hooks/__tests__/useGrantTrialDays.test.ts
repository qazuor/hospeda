// @vitest-environment jsdom
/** HOS-2966 AC-10: "Dar días" posts the right route per mode and refreshes the summary. */
import { VerticalEnum } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchApi } from '@/lib/api/client';
import { buildGrantTrialDaysPath, useGrantTrialDaysMutation } from '../useGrantTrialDays';

vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));
const mockedFetch = vi.mocked(fetchApi);
const userId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const data = {
    previousEndsAt: '2026-10-31T13:00:00.000Z',
    endsAt: '2027-02-08T20:00:00.000Z',
    totalDays: 130
};

function setup() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const wrapper = ({ children }: { readonly children: React.ReactNode }) =>
        React.createElement(QueryClientProvider, { client }, children);
    const { result } = renderHook(() => useGrantTrialDaysMutation(), { wrapper });
    return { result, invalidate };
}

afterEach(() => vi.clearAllMocks());

describe('useGrantTrialDaysMutation', () => {
    it('maps each mode to its admin route', () => {
        expect(buildGrantTrialDaysPath({ mode: 'extend' })).toBe('/api/v1/admin/trials/extend');
        expect(buildGrantTrialDaysPath({ mode: 'reopen' })).toBe('/api/v1/admin/trials/reopen');
    });

    it.each([
        { mode: 'extend' as const, path: '/api/v1/admin/trials/extend' },
        { mode: 'reopen' as const, path: '/api/v1/admin/trials/reopen' }
    ])('$mode posts $path and invalidates the trial summary on success', async ({ mode, path }) => {
        // Arrange
        mockedFetch.mockResolvedValue({ data: { data }, status: 200 });
        const { result, invalidate } = setup();
        // Act
        let response: unknown;
        await act(async () => {
            response = await result.current.mutateAsync({
                userId,
                vertical: VerticalEnum.ACCOMMODATION,
                mode,
                days: 60,
                reason: 'bonus'
            });
        });
        // Assert
        expect(mockedFetch).toHaveBeenCalledWith({
            path,
            method: 'POST',
            body: { userId, vertical: 'accommodation', days: 60, reason: 'bonus' }
        });
        expect(response).toEqual(data);
        expect(invalidate).toHaveBeenCalledWith({ queryKey: ['user-trial-summary', userId] });
    });

    it('does not invalidate when the route fails', async () => {
        mockedFetch.mockRejectedValue(new Error('409'));
        const { result, invalidate } = setup();
        await act(async () => {
            await expect(
                result.current.mutateAsync({
                    userId,
                    vertical: VerticalEnum.VENUE,
                    mode: 'reopen',
                    days: 1,
                    reason: 'x'
                })
            ).rejects.toThrow('409');
        });
        expect(invalidate).not.toHaveBeenCalled();
    });
});
