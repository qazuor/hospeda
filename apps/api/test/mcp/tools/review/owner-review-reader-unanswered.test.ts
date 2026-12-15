/**
 * HOS-2926 (spec §5.5, AC-28) — `readOwnerListingReviews({ filters: {
 * unanswered: true } })` and `readOwnerReviewReplies`.
 *
 * The review models are an in-memory table. The unanswered SQL conditions are a
 * marker the fake applies as "no live reply" (a row flagged `hasLiveReply`), so
 * the test checks that the reader PASSES them, forces `APPROVED`, and reads no
 * vertical without an owner reply. The real SQL is covered by the db
 * integration suite (`accommodation-review-reply-owner-view.integration.test.ts`).
 *
 * @module test/mcp/tools/review/owner-review-reader-unanswered
 */

import { VerticalEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;

const { tables, venueFindAll, replyRows, venueReplyRows } = vi.hoisted(() => ({
    tables: { accommodation: [] as Record<string, unknown>[] },
    venueFindAll: vi.fn(async (..._args: unknown[]) => ({ items: [], total: 0 })),
    replyRows: [] as Record<string, unknown>[],
    venueReplyRows: [] as Record<string, unknown>[]
}));

const UNANSWERED_MARKER = { marker: 'unanswered' } as const;
const VENUE_UNANSWERED_MARKER = { marker: 'venue-unanswered' } as const;

function matches(row: Row, where: Row): boolean {
    return Object.entries(where).every(([key, expected]) => {
        if (expected === undefined) return true;
        if (Array.isArray(expected)) return expected.includes(row[key]);
        if (expected === null) return row[key] === null || row[key] === undefined;
        return row[key] === expected;
    });
}

vi.mock('@repo/db', () => ({
    accommodationReviewUnansweredConditions: () => [UNANSWERED_MARKER],
    listingReviewUnansweredConditions: () => [VENUE_UNANSWERED_MARKER],
    AccommodationReviewModel: class {
        async findAll(where: Row, _options: unknown, conditions: unknown[] = []) {
            const items = tables.accommodation.filter(
                (row) =>
                    matches(row, where) &&
                    (!conditions.includes(UNANSWERED_MARKER) || row.hasLiveReply !== true)
            );
            return { items, total: items.length };
        }
        async count() {
            throw new Error('count must not run in unanswered mode');
        }
    },
    VenueReviewModel: class {
        findAll = venueFindAll;
        count = vi.fn(async () => 0);
    },
    ExperienceReviewModel: class {
        findAll = vi.fn(async () => ({ items: [], total: 0 }));
        count = vi.fn(async () => 0);
    },
    VenueReviewReplyModel: class {
        async findOwnerViewByReviewIds({ reviewIds }: { reviewIds: string[] }) {
            return venueReplyRows.filter((row) => reviewIds.includes(String(row.reviewId)));
        }
    },
    ExperienceReviewReplyModel: class {
        async findOwnerViewByReviewIds() {
            return [];
        }
    },
    AccommodationReviewReplyModel: class {
        async findOwnerViewByReviewIds({ reviewIds }: { reviewIds: string[] }) {
            return replyRows.filter((row) => reviewIds.includes(String(row.reviewId)));
        }
    }
}));

import { readOwnerListingReviews } from '../../../../src/mcp/tools/review/owner-review-reader';
import { readOwnerReviewReplies } from '../../../../src/mcp/tools/review/owner-review-replies';

const ACC = 'a0000000-0000-4000-8000-000000000001';
const VEN = 'b0000000-0000-4000-8000-000000000001';

const review = (id: string, overrides: Row = {}): Row => ({
    id,
    accommodationId: ACC,
    userId: null,
    title: null,
    content: 'texto',
    averageRating: '4',
    lifecycleState: 'ACTIVE',
    moderationState: 'APPROVED',
    deletedAt: null,
    createdAt: new Date('2026-11-10T12:00:00.000Z'),
    ...overrides
});

const scopes = [
    { vertical: VerticalEnum.ACCOMMODATION, listingIds: [ACC] },
    { vertical: VerticalEnum.VENUE, listingIds: [VEN] }
] as const;

beforeEach(() => {
    tables.accommodation = [];
    replyRows.length = 0;
    venueReplyRows.length = 0;
    venueFindAll.mockClear();
});

describe('readOwnerListingReviews with unanswered (HOS-2926)', () => {
    it('returns only APPROVED accommodation reviews with no live reply', async () => {
        // Arrange
        tables.accommodation = [
            review('r-open'),
            review('r-answered', { hasLiveReply: true }),
            review('r-pending', { moderationState: 'PENDING' })
        ];

        // Act
        const result = await readOwnerListingReviews({
            scopes,
            filters: { unanswered: true },
            page: 1,
            pageSize: 10
        });

        // Assert
        expect(result.rows.map((row) => row.id)).toEqual(['r-open']);
        expect(result.total).toBe(1);
        expect(result.countsByState).toEqual({ APPROVED: 1, PENDING: 0, REJECTED: 0 });
    });

    it('reads a venue with the listing unanswered conditions, APPROVED only (HOS-2707)', async () => {
        // Act
        await readOwnerListingReviews({
            scopes,
            filters: { unanswered: true },
            page: 1,
            pageSize: 10
        });

        // Assert
        expect(venueFindAll).toHaveBeenCalledTimes(1);
        const [where, , conditions] = venueFindAll.mock.calls[0] ?? [];
        expect(where).toMatchObject({ moderationState: 'APPROVED', venueId: [VEN] });
        expect(conditions).toEqual([VENUE_UNANSWERED_MARKER]);
    });

    it('answers nothing when combined with a non-public moderation state', async () => {
        // Arrange
        tables.accommodation = [review('r-pending', { moderationState: 'PENDING' })];

        // Act
        const result = await readOwnerListingReviews({
            scopes,
            filters: { unanswered: true, moderationState: 'PENDING' },
            page: 1,
            pageSize: 10
        });

        // Assert
        expect(result.rows).toEqual([]);
        expect(result.total).toBe(0);
    });
});

describe('readOwnerReviewReplies (HOS-2926)', () => {
    it('keys the live replies by review id, keeping every moderation state', async () => {
        // Arrange
        replyRows.push(
            {
                id: 'reply-1',
                reviewId: 'r-1',
                content: 'Gracias',
                moderationState: 'REJECTED',
                createdAt: new Date('2026-11-11T00:00:00.000Z'),
                editedAt: null
            },
            {
                id: 'reply-2',
                reviewId: 'r-other',
                content: 'Otra',
                moderationState: 'APPROVED',
                createdAt: new Date('2026-11-12T00:00:00.000Z'),
                editedAt: new Date('2026-11-13T00:00:00.000Z')
            }
        );

        // Act
        const replies = await readOwnerReviewReplies({ reviewIds: ['r-1', 'r-2'] });

        // Assert
        expect([...replies.keys()]).toEqual(['r-1']);
        expect(replies.get('r-1')).toMatchObject({ id: 'reply-1', moderationState: 'REJECTED' });
    });

    it('answers an empty map without a query for no ids', async () => {
        // Act
        const replies = await readOwnerReviewReplies({ reviewIds: [] });

        // Assert
        expect(replies.size).toBe(0);
    });
});

describe('readOwnerReviewReplies by vertical (HOS-2707)', () => {
    it('looks a venue review up in the venue reply table, never the accommodation one', async () => {
        // Arrange
        replyRows.push({
            id: 'acc-reply',
            reviewId: 'r-v',
            content: 'de alojamiento',
            moderationState: 'APPROVED',
            createdAt: new Date('2026-11-11T00:00:00.000Z'),
            editedAt: null
        });
        venueReplyRows.push({
            id: 'venue-reply',
            reviewId: 'r-v',
            content: 'de local',
            moderationState: 'PENDING',
            createdAt: new Date('2026-11-12T00:00:00.000Z'),
            editedAt: null
        });

        // Act
        const replies = await readOwnerReviewReplies({
            reviewIds: ['r-v'],
            vertical: VerticalEnum.VENUE
        });

        // Assert
        expect(replies.get('r-v')).toMatchObject({ id: 'venue-reply', moderationState: 'PENDING' });
    });
});
