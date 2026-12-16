/**
 * Integration test: `findReceivedByOwner` of the venue and experience reply models
 * (HOS-3050).
 *
 * The owner-wide list must show ONLY publicly visible reviews (APPROVED, ACTIVE,
 * not deleted) of the owner's own, live, non-PURGED listings, name the listing each
 * one is on, and let `unanswered` leave out reviews that carry a LIVE reply.
 */
import { LifecycleStatusEnum, ModerationStatusEnum, PublicationStatusEnum } from '@repo/schemas';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { ExperienceModel } from '../../src/models/experience/experience.model.ts';
import { ExperienceReviewReplyModel } from '../../src/models/experience/experienceReviewReply.model.ts';
import { VenueModel } from '../../src/models/venue/venue.model.ts';
import { VenueReviewReplyModel } from '../../src/models/venue/venueReviewReply.model.ts';
import { destinations } from '../../src/schemas/destination/destination.dbschema.ts';
import { experienceReviews } from '../../src/schemas/experience/experience_review.dbschema.ts';
import { experienceReviewReplies } from '../../src/schemas/experience/experience_review_reply.dbschema.ts';
import { experiences } from '../../src/schemas/experience/experiences.dbschema.ts';
import { users } from '../../src/schemas/user/user.dbschema.ts';
import { venues } from '../../src/schemas/venue/venue.dbschema.ts';
import { venueReviews } from '../../src/schemas/venue/venue_review.dbschema.ts';
import { venueReviewReplies } from '../../src/schemas/venue/venue_review_reply.dbschema.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { closeTestPool, testData, withTestTransaction } from './helpers.ts';

afterAll(async () => closeTestPool());

const CASES = [
    {
        name: 'venue',
        Listing: VenueModel,
        listingTable: venues,
        reviewTable: venueReviews,
        listingKey: 'venueId',
        replyTable: venueReviewReplies,
        replyModel: () => new VenueReviewReplyModel(),
        rating: { food: 5, service: 5, ambiance: 5, value: 5 },
        extra: { type: 'RESTAURANT', businessLines: ['food'] }
    },
    {
        name: 'experience',
        Listing: ExperienceModel,
        listingTable: experiences,
        reviewTable: experienceReviews,
        listingKey: 'experienceId',
        replyTable: experienceReviewReplies,
        replyModel: () => new ExperienceReviewReplyModel(),
        rating: { service: 5, value: 5, guide: 5, overall: 5 },
        extra: { type: 'EXCURSION' }
    }
] as const;

describe.each(CASES)('$name reply model findReceivedByOwner (HOS-3050)', (fixture) => {
    async function seed(tx: DrizzleClient) {
        const owner = testData.user();
        const stranger = testData.user();
        const reviewers = [0, 1, 2, 3, 4, 5].map(() => testData.user());
        const destination = testData.destination();
        await tx.insert(users).values([owner, stranger, ...reviewers]);
        await tx.insert(destinations).values(destination);
        const make = async (ownerId: string, label: string) =>
            new (
                fixture.Listing as new () => {
                    create: (d: never, tx: DrizzleClient) => Promise<{ id: string }>;
                }
            )().create(
                {
                    ownerId,
                    destinationId: destination.id,
                    summary: 'summary',
                    description: 'description',
                    name: `Owner list ${label}`,
                    slug: `owner-list-${label}-${crypto.randomUUID()}`,
                    ...fixture.extra
                } as never,
                tx
            );
        const first = await make(owner.id, 'first');
        const second = await make(owner.id, 'second');
        const foreign = await make(stranger.id, 'foreign');
        const addReview = async (
            listingId: string,
            userId: string,
            extra: Record<string, unknown> = {}
        ) => {
            const [row] = await tx
                .insert(fixture.reviewTable)
                .values({
                    [fixture.listingKey]: listingId,
                    userId,
                    rating: fixture.rating,
                    lifecycleState: LifecycleStatusEnum.ACTIVE,
                    moderationState: ModerationStatusEnum.APPROVED,
                    ...extra
                } as never)
                .returning({ id: fixture.reviewTable.id });
            if (!row) throw new Error('review insert failed');
            return row.id;
        };
        return { owner, stranger, reviewers, first, second, foreign, addReview };
    }

    it('lists the visible reviews of ALL the owner listings and names the listing', async () => {
        await withTestTransaction(async (tx) => {
            const ctx = await seed(tx);
            const [r0, r1, r2, r3, r4] = ctx.reviewers;
            const a = await ctx.addReview(ctx.first.id, r0!.id);
            const b = await ctx.addReview(ctx.second.id, r1!.id);
            await ctx.addReview(ctx.foreign.id, r2!.id); // somebody else's listing
            await ctx.addReview(ctx.first.id, r3!.id, {
                moderationState: ModerationStatusEnum.PENDING
            });
            await ctx.addReview(ctx.first.id, r4!.id, { deletedAt: new Date() });

            const result = await fixture
                .replyModel()
                .findReceivedByOwner(
                    { ownerId: ctx.owner.id, unanswered: false, page: 1, pageSize: 10 },
                    tx
                );

            expect(result.items.map((row) => row.id).sort()).toEqual([a, b].sort());
            expect(result.total).toBe(2);
            const byId = new Map(result.items.map((row) => [row.id, row]));
            expect(byId.get(a)?.listingId).toBe(ctx.first.id);
            expect(byId.get(b)?.listingId).toBe(ctx.second.id);
            expect(byId.get(a)?.listingName).toBe('Owner list first');
        });
    });

    it('returns an empty page for an account that owns no listing', async () => {
        await withTestTransaction(async (tx) => {
            const ctx = await seed(tx);
            await ctx.addReview(ctx.first.id, ctx.reviewers[0]!.id);

            const result = await fixture
                .replyModel()
                .findReceivedByOwner(
                    { ownerId: ctx.reviewers[5]!.id, unanswered: false, page: 1, pageSize: 10 },
                    tx
                );

            expect(result).toEqual({ items: [], total: 0 });
        });
    });

    it('leaves out reviews of a PURGED listing', async () => {
        await withTestTransaction(async (tx) => {
            const ctx = await seed(tx);
            await ctx.addReview(ctx.first.id, ctx.reviewers[0]!.id);
            const kept = await ctx.addReview(ctx.second.id, ctx.reviewers[1]!.id);
            await tx
                .update(fixture.listingTable)
                .set({ publicationStatus: PublicationStatusEnum.PURGED })
                .where(sql`${fixture.listingTable.id} = ${ctx.first.id}`);

            const result = await fixture
                .replyModel()
                .findReceivedByOwner(
                    { ownerId: ctx.owner.id, unanswered: false, page: 1, pageSize: 10 },
                    tx
                );

            expect(result.items.map((row) => row.id)).toEqual([kept]);
        });
    });

    it('unanswered leaves out a review with a LIVE reply and keeps one whose reply was deleted', async () => {
        await withTestTransaction(async (tx) => {
            const ctx = await seed(tx);
            const answered = await ctx.addReview(ctx.first.id, ctx.reviewers[0]!.id);
            const freed = await ctx.addReview(ctx.first.id, ctx.reviewers[1]!.id);
            const open = await ctx.addReview(ctx.second.id, ctx.reviewers[2]!.id);
            await tx.insert(fixture.replyTable).values([
                {
                    reviewId: answered,
                    authorUserId: ctx.owner.id,
                    content: 'Gracias por tu visita, volve cuando quieras.',
                    moderationState: ModerationStatusEnum.APPROVED
                },
                {
                    reviewId: freed,
                    authorUserId: ctx.owner.id,
                    content: 'Gracias por tu visita, volve cuando quieras.',
                    moderationState: ModerationStatusEnum.APPROVED,
                    deletedAt: new Date()
                }
            ] as never);

            const unanswered = await fixture
                .replyModel()
                .findReceivedByOwner(
                    { ownerId: ctx.owner.id, unanswered: true, page: 1, pageSize: 10 },
                    tx
                );
            const all = await fixture
                .replyModel()
                .findReceivedByOwner(
                    { ownerId: ctx.owner.id, unanswered: false, page: 1, pageSize: 10 },
                    tx
                );

            expect(unanswered.items.map((row) => row.id).sort()).toEqual([freed, open].sort());
            expect(unanswered.total).toBe(2);
            expect(all.total).toBe(3);
            expect(all.items.find((row) => row.id === answered)?.replyId).not.toBeNull();
        });
    });

    it('paginates with a stable total', async () => {
        await withTestTransaction(async (tx) => {
            const ctx = await seed(tx);
            for (const reviewer of ctx.reviewers.slice(0, 3)) {
                await ctx.addReview(ctx.first.id, reviewer.id);
            }

            const page2 = await fixture
                .replyModel()
                .findReceivedByOwner(
                    { ownerId: ctx.owner.id, unanswered: false, page: 2, pageSize: 2 },
                    tx
                );

            expect(page2.items).toHaveLength(1);
            expect(page2.total).toBe(3);
        });
    });
});
