/**
 * @file useReviewDimensionVotes.ts
 * @description Per-dimension votes of the venue and experience review form
 * (HOS-3255). Every applicable dimension is required, so a vote can be changed
 * but never removed.
 */

import { useCallback, useState } from 'react';
import type { ReviewDimensionVotes } from '@/lib/venue/review-dimensions-view';

/** State and actions returned by {@link useReviewDimensionVotes}. */
export interface ReviewDimensionVotesState {
    /** Current votes, keyed by dimension id. An absent key means not rated yet. */
    readonly votes: ReviewDimensionVotes;
    /** Sets one dimension's vote. */
    readonly setVote: (dimensionId: string, value: number) => void;
    /** Clears every vote (the form calls this when it closes). */
    readonly reset: () => void;
}

/**
 * Tracks the dimension votes of one review form.
 *
 * @returns The current votes plus the set and reset actions.
 */
export function useReviewDimensionVotes(): ReviewDimensionVotesState {
    const [votes, setVotes] = useState<ReviewDimensionVotes>({});

    const setVote = useCallback((dimensionId: string, value: number) => {
        setVotes((current) => ({ ...current, [dimensionId]: value }));
    }, []);

    const reset = useCallback(() => setVotes({}), []);

    return { votes, setVote, reset };
}
