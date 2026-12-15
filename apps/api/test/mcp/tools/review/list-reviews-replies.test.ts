/**
 * HOS-2926 (spec §5.5, AC-27 to AC-30) — what `list_reviews` says about the
 * owner's replies: `reply` (the live reply in ANY moderation state, the owner's
 * own words, never wrapped), `canReply` (a public review of a replyable vertical with no
 * reply yet) and the `unanswered` filter.
 *
 * The review reader, the reviewer-name reader and the owner-reply reader are
 * mocked at their module boundary; the listing services are spied on their
 * prototypes so the real ownership scope runs.
 *
 * @module test/mcp/tools/review/list-reviews-replies
 */

import { PublicationStatusEnum, VerticalEnum } from '@repo/schemas';
import {
    AccommodationService,
    type Actor,
    ExperienceService,
    VenueService
} from '@repo/service-core';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { ownerReviews, reviewerNames, ownerReplies } = vi.hoisted(() => ({
    ownerReviews: vi.fn(),
    reviewerNames: vi.fn(),
    ownerReplies: vi.fn()
}));

vi.mock('../../../../src/mcp/tools/review/owner-review-reader', () => ({
    readOwnerListingReviews: ownerReviews
}));
vi.mock('../../../../src/mcp/tools/review/reviewer-names', () => ({
    readReviewerDisplayNames: reviewerNames
}));
vi.mock('../../../../src/mcp/tools/review/owner-review-replies', () => ({
    readOwnerReviewReplies: ownerReplies
}));

import { listReviewsTool } from '../../../../src/mcp/tools/review/list-reviews';
import { runTool } from '../../../../src/mcp/tools/run-tool';
import { validateApiEnv } from '../../../../src/utils/env';

const OWNER_ID = '1f2e3d4c-5b6a-4789-8abc-def012345678';
const ACC_ID = 'a1111111-1111-4111-8111-111111111111';
const VEN_ID = 'b1111111-1111-4111-8111-111111111111';
const REVIEW_A = 'e0000000-0000-4000-8000-00000000000a';
const REVIEW_B = 'e0000000-0000-4000-8000-00000000000b';
const REVIEW_C = 'e0000000-0000-4000-8000-00000000000c';
const context = { channel: 'mcp' } as const;
const actor = {
    id: OWNER_ID,
    roles: ['HOST'],
    permissions: [],
    emailVerified: true
} as unknown as Actor;

type AnyResult = never;

const listing = (id: string, name: string) => ({
    id,
    ownerId: OWNER_ID,
    name,
    slug: name.toLowerCase(),
    publicationStatus: PublicationStatusEnum.PUBLISHED
});

function arrangeServices() {
    vi.spyOn(AccommodationService.prototype, 'list').mockImplementation((async () => ({
        data: { items: [listing(ACC_ID, 'Cabañas')], total: 1 }
    })) as unknown as AnyResult);
    vi.spyOn(VenueService.prototype, 'listOwn').mockImplementation((async () => ({
        data: { listings: [listing(VEN_ID, 'Parrilla')] }
    })) as unknown as AnyResult);
    vi.spyOn(ExperienceService.prototype, 'listOwn').mockImplementation((async () => ({
        data: { listings: [] }
    })) as unknown as AnyResult);
}

const readerRow = (overrides: Record<string, unknown>) => ({
    id: REVIEW_A,
    vertical: VerticalEnum.ACCOMMODATION,
    listingId: ACC_ID,
    reviewerId: null,
    title: null,
    content: 'Muy lindo',
    averageRating: 4,
    moderationState: 'APPROVED',
    createdAt: new Date('2026-11-10T12:00:00.000Z'),
    ...overrides
});

const page = (rows: readonly unknown[]) => ({
    rows,
    total: rows.length,
    countsByState: { APPROVED: rows.length, PENDING: 0, REJECTED: 0 }
});

interface Summary {
    readonly id: string;
    readonly canReply: boolean;
    readonly reply: {
        readonly id: string;
        readonly text: string;
        readonly moderationState: string;
        readonly createdAt: string;
        readonly editedAt: string | null;
    } | null;
}

async function run(input: Record<string, unknown>) {
    const result = await runTool({ definition: listReviewsTool, actor, input, context });
    const items = result.ok ? (result.data as unknown as { items: Summary[] }).items : [];
    return { result, items };
}

describe('list_reviews owner replies (HOS-2926)', () => {
    beforeAll(() => {
        validateApiEnv();
    });

    beforeEach(() => {
        arrangeServices();
        reviewerNames.mockResolvedValue(new Map());
        ownerReplies.mockResolvedValue(new Map());
    });

    afterEach(() => {
        vi.restoreAllMocks();
        ownerReviews.mockReset();
        reviewerNames.mockReset();
        ownerReplies.mockReset();
    });

    it('returns a PENDING reply to its owner, unwrapped, and the review is no longer replyable (AC-27)', async () => {
        // Arrange
        ownerReviews.mockResolvedValue(page([readerRow({})]));
        ownerReplies.mockResolvedValue(
            new Map([
                [
                    REVIEW_A,
                    {
                        id: 'r-1',
                        content: 'Gracias por venir',
                        moderationState: 'PENDING',
                        createdAt: new Date('2026-11-11T12:00:00.000Z'),
                        editedAt: null
                    }
                ]
            ])
        );

        // Act
        const { items } = await run({});

        // Assert
        expect(items[0]?.reply).toEqual({
            id: 'r-1',
            text: 'Gracias por venir',
            moderationState: 'PENDING',
            createdAt: '2026-11-11T12:00:00.000Z',
            editedAt: null
        });
        expect(items[0]?.canReply).toBe(false);
    });

    it('marks only a public review without reply as replyable, whatever its replyable vertical (HOS-2707)', async () => {
        // Arrange
        ownerReviews.mockResolvedValue(
            page([
                readerRow({ id: REVIEW_A }),
                readerRow({ id: REVIEW_B, moderationState: 'PENDING' }),
                readerRow({ id: REVIEW_C, vertical: VerticalEnum.VENUE, listingId: VEN_ID })
            ])
        );

        // Act
        const { items } = await run({});

        // Assert
        expect(items.map((item) => [item.id, item.canReply])).toEqual([
            [REVIEW_A, true],
            [REVIEW_B, false],
            [REVIEW_C, true]
        ]);
    });

    it('looks up a venue review reply in the venue reply table and shows it (HOS-2707)', async () => {
        // Arrange
        ownerReviews.mockResolvedValue(
            page([readerRow({ id: REVIEW_C, vertical: VerticalEnum.VENUE, listingId: VEN_ID })])
        );
        ownerReplies.mockResolvedValue(
            new Map([
                [
                    REVIEW_C,
                    {
                        id: 'r-9',
                        content: 'Gracias por venir',
                        moderationState: 'APPROVED',
                        createdAt: new Date('2026-11-11T12:00:00.000Z'),
                        editedAt: null
                    }
                ]
            ])
        );

        // Act
        const { items } = await run({});

        // Assert
        expect(ownerReplies).toHaveBeenCalledWith({
            reviewIds: [REVIEW_C],
            vertical: VerticalEnum.VENUE
        });
        expect(items[0]?.reply?.text).toBe('Gracias por venir');
        expect(items[0]?.canReply).toBe(false);
    });

    it('asks one reply lookup per vertical, each with its own review ids', async () => {
        // Arrange
        ownerReviews.mockResolvedValue(
            page([
                readerRow({ id: REVIEW_A }),
                readerRow({ id: REVIEW_C, vertical: VerticalEnum.VENUE, listingId: VEN_ID })
            ])
        );

        // Act
        await run({});

        // Assert
        expect(ownerReplies).toHaveBeenCalledTimes(2);
        expect(ownerReplies).toHaveBeenCalledWith({
            reviewIds: [REVIEW_A],
            vertical: VerticalEnum.ACCOMMODATION
        });
        expect(ownerReplies).toHaveBeenCalledWith({
            reviewIds: [REVIEW_C],
            vertical: VerticalEnum.VENUE
        });
    });

    it('never marks a review of a PURGED listing as replyable, like the unanswered filter', async () => {
        // Arrange
        vi.spyOn(AccommodationService.prototype, 'list').mockImplementation((async () => ({
            data: {
                items: [
                    {
                        ...listing(ACC_ID, 'Cabañas'),
                        publicationStatus: PublicationStatusEnum.PURGED
                    }
                ],
                total: 1
            }
        })) as unknown as AnyResult);
        ownerReviews.mockResolvedValue(page([readerRow({})]));

        // Act
        const { items } = await run({});

        // Assert
        expect(items[0]?.canReply).toBe(false);
    });

    it('says canReply is eligibility by state, not by plan', () => {
        // Assert
        expect(listReviewsTool.description).toContain(
            "it reflects the review's state, not the user's plan"
        );
    });

    it('passes unanswered to the review reader (AC-28)', async () => {
        // Arrange
        ownerReviews.mockResolvedValue(page([]));

        // Act
        await run({ unanswered: true });

        // Assert
        expect(ownerReviews.mock.calls[0]?.[0].filters).toEqual({ unanswered: true });
    });

    it('accepts unanswered for a venue now that venue reviews can be replied to (HOS-2707)', async () => {
        // Arrange
        ownerReviews.mockResolvedValue(page([]));

        // Act
        const { result } = await run({ unanswered: true, vertical: VerticalEnum.VENUE });

        // Assert
        expect(result.ok).toBe(true);
        expect(ownerReviews.mock.calls[0]?.[0].filters).toMatchObject({ unanswered: true });
    });

    it('no longer says reviews cannot be replied to (AC-30)', () => {
        // Assert
        expect(listReviewsTool.description).not.toContain('cannot be replied to or changed');
        expect(listReviewsTool.description).not.toContain('no "already replied" information');
        expect(listReviewsTool.description).toContain('reply_review');
        expect(listReviewsTool.description).toContain('canReply');
    });
});
