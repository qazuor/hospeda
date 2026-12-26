/**
 * HOS-4136 (AC-F2-1.4): the moderation piece venues and experiences share, over a fake
 * model that answers what the conditional write would. The write itself is proved against
 * PostgreSQL in `test/integration/services/review-moderation-outcome.integration.test.ts`.
 */
import { ServiceErrorCode } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { moderateListingReview } from '../../../src/services/listing/review-moderation-outcome';
import { ServiceError } from '../../../src/types';

type State = 'PENDING' | 'APPROVED' | 'REJECTED';
interface Review {
    readonly id: string;
    readonly listingId: string;
    readonly moderationState: State;
}

const applyModeration = vi.fn();
const recompute = vi.fn();

const row = (moderationState: State): Review => ({
    id: 'review',
    listingId: 'listing',
    moderationState
});

function moderate(review: {
    readonly decision: 'APPROVED' | 'REJECTED';
    readonly expectedState?: State;
}) {
    return moderateListingReview<Review>({
        model: { applyModeration },
        review: { id: 'review', reason: 'why', ...review },
        actorId: 'moderator',
        notFoundMessage: 'Review not found',
        listingIdOf: (found) => found.listingId,
        recompute
    });
}

describe('moderateListingReview', () => {
    beforeEach(() => {
        applyModeration.mockReset();
        recompute.mockReset().mockResolvedValue(undefined);
    });

    it('hands the expected state to the write and recomputes after a change', async () => {
        applyModeration.mockResolvedValue({ row: row('APPROVED'), changed: true });

        const result = await moderate({ decision: 'APPROVED', expectedState: 'PENDING' });

        expect(result).toEqual({ data: { review: row('APPROVED'), transitioned: true } });
        expect(applyModeration).toHaveBeenCalledWith(
            {
                id: 'review',
                decision: 'APPROVED',
                moderatedById: 'moderator',
                reason: 'why',
                expectedState: 'PENDING'
            },
            undefined
        );
        expect(recompute).toHaveBeenCalledTimes(1);
        expect(recompute).toHaveBeenCalledWith('listing');
    });

    it.each([
        'APPROVED',
        'REJECTED'
    ] as const)('answers a conflict with its state (%s), and recomputes nothing, when it changed nothing', async (currentState) => {
        applyModeration.mockResolvedValue({ row: row(currentState), changed: false });

        const result = await moderate({ decision: 'APPROVED', expectedState: 'PENDING' });

        expect(result).toEqual({
            error: {
                code: ServiceErrorCode.ALREADY_EXISTS,
                message: 'Moderation already resolved',
                details: { currentState },
                reason: 'MODERATION_ALREADY_RESOLVED'
            }
        });
        expect(recompute).not.toHaveBeenCalled();
    });

    it('without an expected state, repeating a decision is a success with no recompute', async () => {
        applyModeration.mockResolvedValue({ row: row('APPROVED'), changed: false });

        const result = await moderate({ decision: 'APPROVED' });

        expect(result).toEqual({ data: { review: row('APPROVED'), transitioned: false } });
        expect(recompute).not.toHaveBeenCalled();
    });

    it('answers NOT_FOUND for a missing review, with an expected state too', async () => {
        applyModeration.mockResolvedValue(null);

        const result = await moderate({ decision: 'APPROVED', expectedState: 'PENDING' });

        expect(result.error).toEqual({
            code: ServiceErrorCode.NOT_FOUND,
            message: 'Review not found'
        });
    });

    it('keeps the reason and details of a service error', async () => {
        applyModeration.mockRejectedValue(
            new ServiceError(ServiceErrorCode.FORBIDDEN, 'no', { field: 'x' }, 'SOME_REASON')
        );

        const result = await moderate({ decision: 'APPROVED' });

        expect(result.error).toEqual({
            code: ServiceErrorCode.FORBIDDEN,
            message: 'no',
            details: { field: 'x' },
            reason: 'SOME_REASON'
        });
    });
});
