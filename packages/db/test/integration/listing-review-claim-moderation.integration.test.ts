/**
 * Integration test: `applyModeration` of the venue and experience review models
 * (HOS-3050). Of N concurrent identical decisions exactly one may report the state
 * change: that is what keeps two concurrent approvals from both notifying the owner.
 */
import { LifecycleStatusEnum, ModerationStatusEnum } from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import { ExperienceModel } from '../../src/models/experience/experience.model.ts';
import { ExperienceReviewModel } from '../../src/models/experience/experienceReview.model.ts';
import { VenueModel } from '../../src/models/venue/venue.model.ts';
import { VenueReviewModel } from '../../src/models/venue/venueReview.model.ts';
import { destinations } from '../../src/schemas/destination/destination.dbschema.ts';
import { experienceReviews } from '../../src/schemas/experience/experience_review.dbschema.ts';
import { users } from '../../src/schemas/user/user.dbschema.ts';
import { venueReviews } from '../../src/schemas/venue/venue_review.dbschema.ts';
import { closeTestPool, testData, withTestTransaction } from './helpers.ts';

afterAll(async () => closeTestPool());

const CASES = [
    {
        name: 'venue',
        Listing: VenueModel,
        reviewModel: () => new VenueReviewModel(),
        reviewTable: venueReviews,
        listingKey: 'venueId',
        rating: { food: 5, service: 5, ambiance: 5, value: 5 },
        extra: { type: 'RESTAURANT', businessLines: ['food'] }
    },
    {
        name: 'experience',
        Listing: ExperienceModel,
        reviewModel: () => new ExperienceReviewModel(),
        reviewTable: experienceReviews,
        listingKey: 'experienceId',
        rating: { service: 5, value: 5, guide: 5, overall: 5 },
        extra: { type: 'EXCURSION' }
    }
] as const;

describe.each(CASES)('$name review applyModeration (HOS-3050)', (fixture) => {
    async function seedReview(
        tx: Parameters<Parameters<typeof withTestTransaction>[0]>[0],
        extra: Record<string, unknown> = {}
    ) {
        const owner = testData.user();
        const reviewer = testData.user();
        const admin = testData.user();
        const destination = testData.destination();
        await tx.insert(users).values([owner, reviewer, admin]);
        await tx.insert(destinations).values(destination);
        const listing = await new (
            fixture.Listing as new () => {
                create: (d: never, tx: unknown) => Promise<{ id: string }>;
            }
        )().create(
            {
                ownerId: owner.id,
                destinationId: destination.id,
                summary: 'summary',
                description: 'description',
                name: `Claim ${crypto.randomUUID()}`,
                slug: `claim-${crypto.randomUUID()}`,
                ...fixture.extra
            } as never,
            tx
        );
        const [row] = await tx
            .insert(fixture.reviewTable)
            .values({
                [fixture.listingKey]: listing.id,
                userId: reviewer.id,
                rating: fixture.rating,
                lifecycleState: LifecycleStatusEnum.ACTIVE,
                moderationState: ModerationStatusEnum.PENDING,
                ...extra
            } as never)
            .returning({ id: fixture.reviewTable.id });
        if (!row) throw new Error('review insert failed');
        return { reviewId: row.id, adminId: admin.id };
    }

    const claim = async (
        tx: Parameters<Parameters<typeof withTestTransaction>[0]>[0],
        input: {
            reviewId: string;
            adminId: string;
            decision: 'APPROVED' | 'REJECTED';
            reason?: string;
        }
    ) =>
        (
            await fixture.reviewModel().applyModeration(
                {
                    id: input.reviewId,
                    decision: input.decision,
                    moderatedById: input.adminId,
                    reason: input.reason
                },
                tx
            )
        )?.changed ?? null;

    it('lets exactly one of two simultaneous approvals win', async () => {
        await withTestTransaction(async (tx) => {
            const { reviewId, adminId } = await seedReview(tx);

            const results = await Promise.all([
                claim(tx, { reviewId, adminId, decision: 'APPROVED' }),
                claim(tx, { reviewId, adminId, decision: 'APPROVED' })
            ]);

            expect(results.filter(Boolean)).toHaveLength(1);
        });
    });

    it('reports false for an already approved review and true for a later rejection', async () => {
        await withTestTransaction(async (tx) => {
            const { reviewId, adminId } = await seedReview(tx, {
                moderationState: ModerationStatusEnum.APPROVED
            });

            expect(await claim(tx, { reviewId, adminId, decision: 'APPROVED' })).toBe(false);
            expect(await claim(tx, { reviewId, adminId, decision: 'REJECTED' })).toBe(true);
        });
    });

    it('finds nothing for a soft-deleted review', async () => {
        await withTestTransaction(async (tx) => {
            const { reviewId, adminId } = await seedReview(tx, { deletedAt: new Date() });

            expect(await claim(tx, { reviewId, adminId, decision: 'APPROVED' })).toBeNull();
        });
    });

    it('a no-op decision leaves the stored moderator and reason untouched', async () => {
        await withTestTransaction(async (tx) => {
            const { reviewId, adminId } = await seedReview(tx);
            await claim(tx, { reviewId, adminId, decision: 'APPROVED', reason: 'first' });

            const again = await fixture.reviewModel().applyModeration(
                {
                    id: reviewId,
                    decision: 'APPROVED',
                    moderatedById: adminId,
                    reason: 'second'
                },
                tx
            );

            expect(again?.changed).toBe(false);
            expect((again?.row as { moderationReason?: string | null }).moderationReason).toBe(
                'first'
            );
        });
    });
});

describe.each(CASES)('$name review claimOwnerNotice (HOS-3116)', (fixture) => {
    async function seed(
        tx: Parameters<Parameters<typeof withTestTransaction>[0]>[0],
        state: ModerationStatusEnum,
        extra: Record<string, unknown> = {}
    ) {
        const owner = testData.user();
        const reviewer = testData.user();
        const destination = testData.destination();
        await tx.insert(users).values([owner, reviewer]);
        await tx.insert(destinations).values(destination);
        const listing = await new (
            fixture.Listing as new () => {
                create: (d: never, tx: unknown) => Promise<{ id: string }>;
            }
        )().create(
            {
                ownerId: owner.id,
                destinationId: destination.id,
                summary: 'summary',
                description: 'description',
                name: `Claim ${crypto.randomUUID()}`,
                slug: `claim-${crypto.randomUUID()}`,
                ...fixture.extra
            } as never,
            tx
        );
        const [row] = await tx
            .insert(fixture.reviewTable)
            .values({
                [fixture.listingKey]: listing.id,
                userId: reviewer.id,
                rating: fixture.rating,
                averageRating: 4.5,
                lifecycleState: LifecycleStatusEnum.ACTIVE,
                moderationState: state,
                ...extra
            } as never)
            .returning({ id: fixture.reviewTable.id });
        if (!row) throw new Error('review insert failed');
        return { reviewId: row.id, listingId: listing.id, ownerId: owner.id };
    }

    const claim = (tx: Parameters<Parameters<typeof withTestTransaction>[0]>[0], id: string) =>
        fixture.reviewModel().claimOwnerNotice({ id }, tx);

    it('born APPROVED: the first claim wins with the rating and listing, the second gets nothing', async () => {
        await withTestTransaction(async (tx) => {
            const { reviewId, listingId } = await seed(tx, ModerationStatusEnum.APPROVED);

            const first = await claim(tx, reviewId);
            const second = await claim(tx, reviewId);

            expect(first).toEqual({
                averageRating: 4.5,
                [fixture.listingKey]: listingId,
                claimedAt: expect.any(Date)
            });
            expect(second).toBeNull();
        });
    });

    it('held (PENDING): nothing to claim; once approved by an admin the claim wins once', async () => {
        await withTestTransaction(async (tx) => {
            const { reviewId, ownerId } = await seed(tx, ModerationStatusEnum.PENDING);
            expect(await claim(tx, reviewId)).toBeNull();

            await fixture
                .reviewModel()
                .applyModeration(
                    { id: reviewId, decision: 'APPROVED', moderatedById: ownerId },
                    tx
                );

            expect(await claim(tx, reviewId)).not.toBeNull();
            expect(await claim(tx, reviewId)).toBeNull();
        });
    });

    it('REJECTED: never claimable', async () => {
        await withTestTransaction(async (tx) => {
            const { reviewId } = await seed(tx, ModerationStatusEnum.REJECTED);

            expect(await claim(tx, reviewId)).toBeNull();
        });
    });

    it('APPROVED, announced, rejected, then re-approved: no second notice', async () => {
        await withTestTransaction(async (tx) => {
            const { reviewId, ownerId } = await seed(tx, ModerationStatusEnum.APPROVED);
            expect(await claim(tx, reviewId)).not.toBeNull();
            const model = fixture.reviewModel();
            await model.applyModeration(
                { id: reviewId, decision: 'REJECTED', moderatedById: ownerId },
                tx
            );
            await model.applyModeration(
                { id: reviewId, decision: 'APPROVED', moderatedById: ownerId },
                tx
            );

            expect(await claim(tx, reviewId)).toBeNull();
        });
    });

    it('lets exactly one of two simultaneous claims win', async () => {
        await withTestTransaction(async (tx) => {
            const { reviewId } = await seed(tx, ModerationStatusEnum.APPROVED);

            const results = await Promise.all([claim(tx, reviewId), claim(tx, reviewId)]);

            expect(results.filter(Boolean)).toHaveLength(1);
        });
    });

    it('never claims an inactive or soft-deleted review', async () => {
        await withTestTransaction(async (tx) => {
            const inactive = await seed(tx, ModerationStatusEnum.APPROVED, {
                lifecycleState: LifecycleStatusEnum.ARCHIVED
            });
            const deleted = await seed(tx, ModerationStatusEnum.APPROVED, {
                deletedAt: new Date()
            });

            expect(await claim(tx, inactive.reviewId)).toBeNull();
            expect(await claim(tx, deleted.reviewId)).toBeNull();
        });
    });
});
