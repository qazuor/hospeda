/**
 * HOS-2707: the owner reply schemas of venue and experience reviews. They share
 * the accommodation bounds, and the public projection must never carry the
 * author or the moderation data.
 */
import { describe, expect, it } from 'vitest';
import { ACCOMMODATION_REVIEW_REPLY_MAX } from '../../../src/entities/accommodationReview/accommodationReview.reply.schema.js';
import {
    LISTING_REVIEW_REPLY_MAX,
    ListingReceivedReviewsQuerySchema,
    ListingReviewReplyAdminListQuerySchema,
    ListingReviewReplyBodySchema,
    ListingReviewReplyOwnerSchema,
    ListingReviewReplyPublicSchema
} from '../../../src/entities/listing-review-reply/listing-review-reply.schema.js';

const UUID = '3f1c2b1e-6a7d-4f0e-9d3b-2f5f2c7e9a10';

describe('ListingReviewReplyBodySchema', () => {
    it('trims the text', () => {
        const parsed = ListingReviewReplyBodySchema.parse({ content: '  Gracias  ' });
        expect(parsed.content).toBe('Gracias');
    });

    it('rejects a blank reply', () => {
        expect(ListingReviewReplyBodySchema.safeParse({ content: '   ' }).success).toBe(false);
    });

    it('accepts exactly the maximum and rejects one more', () => {
        const ok = 'a'.repeat(LISTING_REVIEW_REPLY_MAX);
        expect(ListingReviewReplyBodySchema.safeParse({ content: ok }).success).toBe(true);
        expect(ListingReviewReplyBodySchema.safeParse({ content: `${ok}a` }).success).toBe(false);
    });

    it('shares the accommodation bound (one definition of a reply)', () => {
        expect(LISTING_REVIEW_REPLY_MAX).toBe(ACCOMMODATION_REVIEW_REPLY_MAX);
    });
});

describe('ListingReviewReplyPublicSchema', () => {
    it('drops the author and the moderation data', () => {
        const parsed = ListingReviewReplyPublicSchema.parse({
            content: 'Gracias',
            createdAt: '2026-11-01T00:00:00Z',
            editedAt: null,
            authorUserId: 'secret',
            moderationState: 'PENDING'
        });
        expect(parsed).not.toHaveProperty('authorUserId');
        expect(parsed).not.toHaveProperty('moderationState');
    });
});

describe('ListingReviewReplyOwnerSchema', () => {
    it('keeps the moderation state the author is allowed to see', () => {
        const parsed = ListingReviewReplyOwnerSchema.parse({
            id: UUID,
            reviewId: UUID,
            content: 'Gracias',
            createdAt: '2026-11-01T00:00:00Z',
            editedAt: null,
            moderationState: 'PENDING',
            authorUserId: 'secret'
        });
        expect(parsed.moderationState).toBe('PENDING');
        expect(parsed).not.toHaveProperty('authorUserId');
    });
});

describe('ListingReceivedReviewsQuerySchema', () => {
    it('reads unanswered from the raw query string', () => {
        expect(ListingReceivedReviewsQuerySchema.parse({ unanswered: 'true' }).unanswered).toBe(
            true
        );
        expect(ListingReceivedReviewsQuerySchema.parse({}).unanswered).toBe(false);
    });
});

describe('ListingReviewReplyAdminListQuerySchema', () => {
    it('rejects a malformed listing id', () => {
        expect(ListingReviewReplyAdminListQuerySchema.safeParse({ listingId: 'x' }).success).toBe(
            false
        );
    });
});
