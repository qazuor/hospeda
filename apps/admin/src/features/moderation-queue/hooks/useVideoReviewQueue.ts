import {
    AccommodationVideoReviewItemSchema,
    AccommodationVideoReviewListSchema,
    ListingVideoReviewItemSchema,
    ListingVideoReviewListSchema
} from '@repo/schemas';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { fetchApi } from '@/lib/api/client';
import type { ModerationDecisionInput } from '../types';
import { keepPreviousPage } from '../utils/keep-previous-page';
import { useModerationDecision } from './useModerationDecision';

/** URL and pagination of the video queue. */
export const videoQueueSearch = z.object({
    vertical: z.enum(['all', 'accommodation', 'venue', 'experience']).catch('accommodation'),
    page: z.number().int().positive().catch(1)
});

const reviewList = z.union([AccommodationVideoReviewListSchema, ListingVideoReviewListSchema]);
const reviewResult = z.union([AccommodationVideoReviewItemSchema, ListingVideoReviewItemSchema]);
const collections = {
    accommodation: 'accommodations',
    venue: 'venues',
    experience: 'experiences'
} as const;

/** A video with its listing and owner context. */
export type VideoQueueItem = z.infer<typeof reviewList>['items'][number];

/** Fetches a page of pending videos and submits decisions against those pending assets. */
export function useVideoReviewQueue({
    vertical,
    page
}: {
    readonly vertical: keyof typeof collections;
    readonly page: number;
}) {
    const base = `/api/v1/admin/${collections[vertical]}`;
    const queryKey = ['video-review-queue', vertical] as const;
    const query = useQuery({
        queryKey: [...queryKey, page],
        placeholderData: keepPreviousPage({ queryKey }),
        queryFn: async ({ signal }) => {
            const { data } = await fetchApi({
                path: `${base}/videos/review?page=${page}`,
                schema: reviewList,
                signal
            });
            return data;
        }
    });
    const decisions = useModerationDecision({
        queryKey,
        mutationFn: ({ item, decision, reason }: ModerationDecisionInput<VideoQueueItem>) =>
            fetchApi({
                path: `${base}/${item.listing.id}/videos/${item.id}/moderation`,
                method: 'PATCH',
                body: { decision, expectedState: 'PENDING', rejectionReason: reason },
                schema: reviewResult
            })
    });
    return { query, decisions };
}
