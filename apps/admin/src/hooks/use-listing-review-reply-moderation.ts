/**
 * @file use-listing-review-reply-moderation.ts
 * @description TanStack Query hooks for the venue and experience review reply
 * moderation queue (HOS-2707). Same contract as the accommodation hooks
 * (`use-accommodation-review-reply-moderation.ts`), one hook pair for both
 * verticals, keyed by the vertical.
 */

import type { ListingReviewReplyAdminItem } from '@repo/schemas';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { fetchApi } from '@/lib/api/client';

import type { ModerationDecision, ModerationStateFilter } from './use-host-trade-moderation';

export type { ModerationDecision, ModerationStateFilter };

/** The verticals whose owner replies are moderated here. */
export type ListingReplyVertical = 'venue' | 'experience';

/** Admin API path segment of each vertical. */
const SEGMENT: Readonly<Record<ListingReplyVertical, string>> = {
    venue: 'venues',
    experience: 'experiences'
};

/** Query keys for the listing review reply moderation queue. */
export const listingReviewReplyModerationQueryKeys = {
    all: ['listing-review-reply-moderation'] as const,
    replyList: (vertical: ListingReplyVertical, filters: ListingReviewReplyFilters) =>
        [...listingReviewReplyModerationQueryKeys.all, vertical, 'replies', filters] as const
};

/** Pagination metadata returned by the API. */
export interface ListingReplyPaginationMeta {
    readonly page: number;
    readonly pageSize: number;
    readonly total: number;
    readonly totalPages: number;
}

/** Filters accepted by `GET /admin/{venues|experiences}/reviews/replies`. */
export interface ListingReviewReplyFilters {
    readonly page?: number;
    readonly pageSize?: number;
    readonly listingId?: string;
    readonly moderationState?: ModerationStateFilter;
}

/** A paginated page of the reply queue. */
export interface ListingReviewReplyPage {
    readonly items: ListingReviewReplyAdminItem[];
    readonly pagination: ListingReplyPaginationMeta;
}

/** The moderation input accepted by the reply mutation. */
export interface ModerateListingReviewReplyInput {
    readonly id: string;
    readonly decision: ModerationDecision;
    readonly reason?: string;
}

/** Serialises a filter object into query params, dropping what was not set. */
function buildQuery(filters: object): string {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(filters)) {
        if (value === undefined || value === null || value === '') continue;
        params.set(key, String(value));
    }
    return params.toString();
}

async function fetchReplies(
    vertical: ListingReplyVertical,
    filters: ListingReviewReplyFilters
): Promise<ListingReviewReplyPage> {
    const query = buildQuery(filters);
    const result = await fetchApi<{ success: boolean; data: ListingReviewReplyPage }>({
        path: `/api/v1/admin/${SEGMENT[vertical]}/reviews/replies${query ? `?${query}` : ''}`
    });
    return result.data.data;
}

/** Only proves that the verdict was answered: the lists read the reply again. */
const moderatedReplySchema = z.object({ id: z.string() });

async function moderateReplyRequest(
    vertical: ListingReplyVertical,
    input: ModerateListingReviewReplyInput
) {
    const body: Record<string, unknown> = { decision: input.decision };
    if (input.reason !== undefined && input.reason !== '') body.reason = input.reason;
    const result = await fetchApi({
        path: `/api/v1/admin/${SEGMENT[vertical]}/reviews/replies/${input.id}/moderate`,
        method: 'POST',
        body,
        // An answer nobody can read must not pass for a recorded verdict.
        schema: moderatedReplySchema
    });
    return result.data;
}

/**
 * Fetches the reply moderation queue of a vertical. Deliberately NOT scoped to
 * PENDING by default: an APPROVED reply may still need to be taken down.
 *
 * @param vertical - `venue` or `experience`.
 * @param filters - Pagination and filter parameters.
 */
export function useListingReviewRepliesQueue(
    vertical: ListingReplyVertical,
    filters: ListingReviewReplyFilters = {}
) {
    return useQuery({
        queryKey: listingReviewReplyModerationQueryKeys.replyList(vertical, filters),
        queryFn: () => fetchReplies(vertical, filters),
        staleTime: 30_000
    });
}

/**
 * Records a verdict on a reply. Invalidates the whole moderation root so every
 * filtered list refreshes.
 *
 * @param vertical - `venue` or `experience`.
 */
export function useModerateListingReviewReply(vertical: ListingReplyVertical) {
    const queryClient = useQueryClient();
    return useMutation({
        meta: { errorNotice: 'silent' },
        mutationFn: (input: ModerateListingReviewReplyInput) =>
            moderateReplyRequest(vertical, input),
        onSuccess: () => {
            queryClient.invalidateQueries({
                queryKey: listingReviewReplyModerationQueryKeys.all
            });
        }
    });
}
