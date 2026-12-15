/**
 * @file use-listing-review-reply-moderation.test.tsx
 * @description The venue and experience review reply moderation hooks (HOS-2707).
 *
 * The assertions concentrate on what fails SILENTLY: the vertical's own endpoint,
 * a filter dropped from the query string, a response unwrapped one level short,
 * and a cache not invalidated after a verdict.
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockFetchApi = vi.fn();

vi.mock('@/lib/api/client', () => ({
    fetchApi: (args: unknown) => mockFetchApi(args)
}));

import {
    listingReviewReplyModerationQueryKeys,
    useListingReviewRepliesQueue,
    useModerateListingReviewReply
} from '../use-listing-review-reply-moderation';

function buildWrapper() {
    const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
    });
    const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    return { wrapper, queryClient };
}

const lastCall = () => mockFetchApi.mock.calls.at(-1)?.[0] ?? {};

describe.each([
    ['venue', 'venues'],
    ['experience', 'experiences']
] as const)('listing review reply moderation (%s)', (vertical, segment) => {
    beforeEach(() => {
        mockFetchApi.mockReset();
    });

    it('unwraps the page the API nested twice', async () => {
        mockFetchApi.mockResolvedValue({
            data: {
                success: true,
                data: {
                    items: [{ id: 'reply-1' }],
                    pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 }
                }
            }
        });
        const { wrapper } = buildWrapper();
        const { result } = renderHook(() => useListingReviewRepliesQueue(vertical), { wrapper });

        await waitFor(() => expect(result.current.isSuccess).toBe(true));
        expect(result.current.data?.items).toEqual([{ id: 'reply-1' }]);
    });

    it('reads the vertical endpoint with every filter in the query string', async () => {
        mockFetchApi.mockResolvedValue({
            data: { success: true, data: { items: [], pagination: {} } }
        });
        const { wrapper } = buildWrapper();
        const { result } = renderHook(
            () =>
                useListingReviewRepliesQueue(vertical, {
                    listingId: 'l-1',
                    moderationState: 'PENDING',
                    page: 2
                }),
            { wrapper }
        );

        await waitFor(() => expect(result.current.isSuccess).toBe(true));
        const path: string = lastCall().path;
        expect(path).toContain(`/admin/${segment}/reviews/replies`);
        expect(path).toContain('listingId=l-1');
        expect(path).toContain('moderationState=PENDING');
        expect(path).toContain('page=2');
    });

    it('omits a moderation state that was not set', async () => {
        mockFetchApi.mockResolvedValue({
            data: { success: true, data: { items: [], pagination: {} } }
        });
        const { wrapper } = buildWrapper();
        const { result } = renderHook(
            () => useListingReviewRepliesQueue(vertical, { listingId: 'l-1' }),
            { wrapper }
        );

        await waitFor(() => expect(result.current.isSuccess).toBe(true));
        expect(lastCall().path).not.toContain('moderationState');
        expect(lastCall().path).not.toContain('undefined');
    });

    it('posts the decision to the vertical reply moderate endpoint', async () => {
        mockFetchApi.mockResolvedValue({ data: { data: { id: 'reply-1' } } });
        const { wrapper } = buildWrapper();
        const { result } = renderHook(() => useModerateListingReviewReply(vertical), { wrapper });

        result.current.mutate({ id: 'reply-1', decision: 'REJECTED', reason: 'Datos personales' });

        await waitFor(() => expect(result.current.isSuccess).toBe(true));
        expect(lastCall().path).toBe(`/api/v1/admin/${segment}/reviews/replies/reply-1/moderate`);
        expect(lastCall().method).toBe('POST');
        expect(lastCall().body).toEqual({ decision: 'REJECTED', reason: 'Datos personales' });
    });

    it('omits an empty reason and invalidates the whole queue after a verdict', async () => {
        mockFetchApi.mockResolvedValue({ data: { data: { id: 'reply-1' } } });
        const { wrapper, queryClient } = buildWrapper();
        const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
        const { result } = renderHook(() => useModerateListingReviewReply(vertical), { wrapper });

        result.current.mutate({ id: 'reply-1', decision: 'APPROVED', reason: '' });

        await waitFor(() => expect(result.current.isSuccess).toBe(true));
        expect(lastCall().body).toEqual({ decision: 'APPROVED' });
        expect(invalidate).toHaveBeenCalledWith({
            queryKey: listingReviewReplyModerationQueryKeys.all
        });
    });
});
