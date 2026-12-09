import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import * as newsletterHooks from './index';
import * as scheduleHooks from './use-newsletter-schedules';
import {
    newsletterScheduleQueryKeys,
    useScheduleConfig,
    useScheduleControl,
    useSimulateSchedule
} from './use-newsletter-schedules';

const fetchApi = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ fetchApi }));

it('loads the soft cap from the admin config and invalidates schedules only for writes', async () => {
    fetchApi.mockReset().mockResolvedValue({ data: { data: { softCapDays: 9 } } });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const target = { scheduleId: 'schedule-1' };
    const { result } = renderHook(
        () => ({
            config: useScheduleConfig(),
            control: useScheduleControl(target),
            simulate: useSimulateSchedule(target)
        }),
        {
            wrapper: ({ children }: Readonly<{ children: ReactNode }>) => (
                <QueryClientProvider client={client}>{children}</QueryClientProvider>
            )
        }
    );

    await waitFor(() => expect(result.current.config.data?.softCapDays).toBe(9));
    expect(fetchApi).toHaveBeenCalledWith(
        expect.objectContaining({ path: '/api/v1/admin/newsletter/schedules/config' })
    );
    await act(async () => {
        await result.current.simulate.mutateAsync();
    });
    expect(invalidate).not.toHaveBeenCalled();
    expect(fetchApi).toHaveBeenCalledWith(
        expect.objectContaining({
            path: '/api/v1/admin/newsletter/schedules/schedule-1/simulate',
            method: 'POST'
        })
    );

    await act(async () => {
        await result.current.control.mutateAsync({ action: 'skip-until', until: null });
    });
    expect(fetchApi).toHaveBeenCalledWith({
        path: '/api/v1/admin/newsletter/schedules/schedule-1/skip-until',
        method: 'POST',
        body: { until: null }
    });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: newsletterScheduleQueryKeys.lists });
    expect(invalidate).toHaveBeenCalledWith({
        queryKey: newsletterScheduleQueryKeys.detail(target)
    });
});
it('exposes schedule hooks and query keys from the newsletter barrel', () => {
    expect(newsletterHooks).toMatchObject(scheduleHooks);
});
