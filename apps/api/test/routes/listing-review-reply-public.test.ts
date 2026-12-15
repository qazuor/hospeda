/**
 * @fileoverview The owner's reply on the PUBLIC review lists of venues and
 * experiences (HOS-2707): each review carries its publicly visible reply, and
 * the reply carries no author or moderation data.
 */
import {
    ExperienceReviewReplyService,
    ExperienceReviewService,
    VenueReviewReplyService,
    VenueReviewService
} from '@repo/service-core';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../src/app.js';
import type { AppOpenAPI } from '../../src/types.js';

const LISTING_ID = '11111111-1111-4111-8111-111111111111';
const REVIEW_WITH_REPLY = '22222222-2222-4222-8222-222222222222';
const REVIEW_WITHOUT = '33333333-3333-4333-8333-333333333333';
const USER_ID = '44444444-4444-4444-8444-444444444444';

const reviewRow = (id: string, listingKey: string) => ({
    id,
    [listingKey]: LISTING_ID,
    userId: USER_ID,
    title: 'Muy bueno',
    content: 'Todo excelente',
    // Omitted: the rating breakdown is optional and its dimensions differ per vertical.
    averageRating: 4.5,
    overallRating: 4.5,
    reviewerName: null,
    createdAt: new Date('2026-11-01T00:00:00Z'),
    updatedAt: new Date('2026-11-01T00:00:00Z')
});

const replies = new Map([
    [
        REVIEW_WITH_REPLY,
        {
            content: 'Gracias por venir',
            createdAt: new Date('2026-11-02T00:00:00Z'),
            editedAt: null
        }
    ]
]);

describe('public review lists carry the owner reply', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    const fetchList = async (segment: string) =>
        app.request(`/api/v1/public/${segment}/${LISTING_ID}/reviews`, {
            headers: { 'user-agent': 'vitest', accept: 'application/json' }
        });

    it.each([
        ['venues', 'venueId', VenueReviewService, VenueReviewReplyService, 'listByVenue'],
        [
            'experiences',
            'experienceId',
            ExperienceReviewService,
            ExperienceReviewReplyService,
            'listByExperience'
        ]
    ] as const)('%s: embeds the reply of a review and null for the rest', async (segment, listingKey, ReviewService, ReplyService, method) => {
        (
            vi.spyOn(ReviewService.prototype as never, method as never) as unknown as {
                mockResolvedValue: (v: unknown) => void;
            }
        ).mockResolvedValue({
            data: {
                reviews: [
                    reviewRow(REVIEW_WITH_REPLY, listingKey),
                    reviewRow(REVIEW_WITHOUT, listingKey)
                ],
                total: 2
            }
        } as never);
        const replySpy = vi
            .spyOn(ReplyService.prototype, 'getPublicRepliesByReviewIds')
            .mockResolvedValue(replies);

        const res = await fetchList(segment);

        expect(res.status).toBe(200);
        const body = (await res.json()) as {
            data: { items: Array<{ id: string; reply: Record<string, unknown> | null }> };
        };
        expect(replySpy).toHaveBeenCalledWith({ reviewIds: [REVIEW_WITH_REPLY, REVIEW_WITHOUT] });
        const withReply = body.data.items.find((item) => item.id === REVIEW_WITH_REPLY);
        const without = body.data.items.find((item) => item.id === REVIEW_WITHOUT);
        expect(withReply?.reply?.content).toBe('Gracias por venir');
        expect(withReply?.reply).not.toHaveProperty('authorUserId');
        expect(withReply?.reply).not.toHaveProperty('moderationState');
        expect(without?.reply).toBeNull();
    });
});
