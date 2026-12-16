/**
 * The initial moderation state of a venue or experience review (HOS-3116): the
 * accommodation rule. Published at once; held only when the content filter flags the
 * text or could not evaluate it.
 */
import { ModerationStatusEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockModerateText, mockThreshold } = vi.hoisted(() => ({
    mockModerateText: vi.fn(),
    mockThreshold: vi.fn()
}));
vi.mock('@repo/content-moderation', () => ({
    moderateText: mockModerateText,
    MODERATION_PENDING_THRESHOLD: 0.5
}));
vi.mock('../../../src/services/contentModeration/get-threshold-for-context', () => ({
    getThresholdForContext: mockThreshold
}));

import { resolveListingReviewInitialState } from '../../../src/services/listing/review-initial-moderation';

beforeEach(() => {
    mockModerateText.mockReset();
    mockThreshold.mockReset();
    mockThreshold.mockResolvedValue({ pending: 0.5 });
});

describe.each([
    'venue',
    'experience'
] as const)('resolveListingReviewInitialState (%s)', (entityType) => {
    it('publishes a clean review at once', async () => {
        mockModerateText.mockResolvedValue({ score: 0, degraded: false });

        const state = await resolveListingReviewInitialState({
            entityType,
            title: 'Great',
            content: 'Lovely place'
        });

        expect(state).toBe(ModerationStatusEnum.APPROVED);
        expect(mockModerateText).toHaveBeenCalledWith({
            text: 'Great Lovely place',
            context: 'review'
        });
    });

    it('holds an offensive review as PENDING', async () => {
        mockModerateText.mockResolvedValue({ score: 0.9, degraded: false });

        const state = await resolveListingReviewInitialState({ entityType, content: 'rude text' });

        expect(state).toBe(ModerationStatusEnum.PENDING);
    });

    it('holds a review the filter could not evaluate as PENDING', async () => {
        mockModerateText.mockResolvedValue({ score: 0, degraded: true });

        const state = await resolveListingReviewInitialState({ entityType, content: 'text' });

        expect(state).toBe(ModerationStatusEnum.PENDING);
    });

    it('publishes a review with no text without calling the filter', async () => {
        const state = await resolveListingReviewInitialState({ entityType });

        expect(state).toBe(ModerationStatusEnum.APPROVED);
        expect(mockModerateText).not.toHaveBeenCalled();
        expect(mockThreshold).not.toHaveBeenCalled();
    });

    it('honours the DB-backed threshold', async () => {
        mockThreshold.mockResolvedValue({ pending: 0.95 });
        mockModerateText.mockResolvedValue({ score: 0.9, degraded: false });

        const state = await resolveListingReviewInitialState({ entityType, content: 'text' });

        expect(state).toBe(ModerationStatusEnum.APPROVED);
    });
});
