/**
 * SPEC-239 — Integration test for venue review moderation (HOS-3116).
 *
 * Split out of `spec-239-venue-listing.integration.test.ts` to keep that file
 * under the 500-line limit. Asserts, against a REAL ephemeral PostgreSQL
 * database: a clean review is published at once, the listing rating is
 * recomputed on create and on reject, a review without the granular breakdown
 * is accepted, and the moderation queue filters by state and permission.
 *
 * @module spec-239-venue-review-moderation.integration.test
 */

import type { DrizzleClient } from '@repo/db';
import { sql, users, VenueModel, venueReviewModel } from '@repo/db';
import {
    ModerationStatusEnum,
    PermissionEnum,
    PublicationStatusEnum,
    RoleEnum
} from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { VenueReviewService } from '../../../src/services/venue/venue.review.service';
import { VenueService } from '../../../src/services/venue/venue.service';
import type { Actor, ServiceContext } from '../../../src/types';
import { createLoggerMock } from '../../utils/modelMockFactory';
import {
    closeServiceTestPool,
    getServiceTestDb,
    seedVenue,
    withServiceTestTransaction
} from './helpers';

/** Creates a tourist actor with venue review-create permission. */
function createTouristActor(userId: string): Actor {
    return {
        id: userId,
        roles: [RoleEnum.USER],
        permissions: [PermissionEnum.VENUE_REVIEW_CREATE]
    };
}

/** Inserts a minimal user row and returns its ID (used for tourist actors). */
async function seedTouristUser(tx: DrizzleClient): Promise<string> {
    const userId = crypto.randomUUID();
    const uid = userId.slice(0, 8);
    await tx.insert(users).values({
        id: userId,
        email: `tourist-${uid}@example.com`,
        displayName: `Tourist ${uid}`,
        emailVerified: true,
        lifecycleState: 'ACTIVE'
    } as typeof users.$inferInsert);
    return userId;
}

describe('SPEC-239 — Venue review moderation (integration)', () => {
    let venueService: VenueService;
    let reviewService: VenueReviewService;
    let adminActor: Actor;
    /** DB-backed super-admin user ID (seeded in beforeAll, cleaned up in afterAll). */
    let seededAdminId: string;

    beforeAll(async () => {
        const db = getServiceTestDb();
        const loggerConfig = { logger: createLoggerMock() };
        venueService = new VenueService(loggerConfig);
        reviewService = new VenueReviewService(loggerConfig);

        // Real admin row so the moderatedById FK is satisfied; inserted outside any
        // test transaction, so it is deleted in afterAll.
        seededAdminId = crypto.randomUUID();
        await db.insert(users).values({
            id: seededAdminId,
            slug: `test-admin-${seededAdminId.slice(0, 8)}`,
            email: `seeded-admin-${seededAdminId.slice(0, 8)}@test.local`,
            displayName: 'Seeded Test Admin',
            emailVerified: true,
            lifecycleState: 'ACTIVE',
            role: RoleEnum.SUPER_ADMIN
        } as typeof users.$inferInsert);

        adminActor = {
            id: seededAdminId,
            roles: [RoleEnum.SUPER_ADMIN],
            permissions: Object.values(PermissionEnum)
        };
    });

    afterAll(async () => {
        if (seededAdminId) {
            const { eq } = await import('@repo/db');
            await getServiceTestDb().delete(users).where(eq(users.id, seededAdminId));
        }
        await closeServiceTestPool();
    });

    // -----------------------------------------------------------------------
    // T-8: Review submit (APPROVED at once, HOS-3116) → rating recompute → admin reject → recompute
    // -----------------------------------------------------------------------

    it('keeps a saved review and the previous rating when the rating query fails', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { venueId } = await seedVenue(tx, {
                publicationStatus: PublicationStatusEnum.PUBLISHED
            });
            const actor = createTouristActor(await seedTouristUser(tx));
            const model = new VenueModel();
            await model.update({ id: venueId }, { reviewsCount: 3, averageRating: 4 }, tx);
            const read = vi
                .spyOn(venueReviewModel, 'findAllRows')
                .mockImplementation(async (options) => {
                    if (!options.tx) throw new Error('expected a transaction');
                    await options.tx.execute(sql`select 1 / 0`);
                    return [];
                });
            try {
                const result = await reviewService.create(
                    actor,
                    {
                        venueId,
                        rating: { food: 5, service: 4, ambiance: 4, value: 4 },
                        title: 'Excellent place!',
                        content: 'Great food, fast service, lovely ambiance.'
                    },
                    { tx }
                );
                expect(read).toHaveBeenCalledOnce();
                expect(result.error).toBeUndefined();
                expect(await venueReviewModel.count({ venueId }, { tx })).toBe(1);
                expect(await model.findById(venueId, tx)).toMatchObject({
                    reviewsCount: 3,
                    averageRating: 4
                });
            } finally {
                read.mockRestore();
            }
        });
    });

    it('T-8: review lifecycle — published on create → listing rating recomputed → rejection recomputes', async () => {
        await withServiceTestTransaction(async (tx) => {
            // Arrange: PUBLISHED listing so the tourist reviewer can see it
            const { venueId } = await seedVenue(tx, {
                publicationStatus: PublicationStatusEnum.PUBLISHED
            });
            const touristUserId = await seedTouristUser(tx);
            const touristActor = createTouristActor(touristUserId);
            const ctx: ServiceContext = { tx };

            // Act-1: tourist submits review
            const createResult = await reviewService.create(
                touristActor,
                {
                    venueId,
                    rating: { food: 5, service: 4, ambiance: 4, value: 4 },
                    title: 'Excellent place!',
                    content: 'Great food, fast service, lovely ambiance.'
                },
                ctx
            );

            // Assert review is published at once (HOS-3116)
            expect(createResult.error).toBeUndefined();
            expect(createResult.data).toBeDefined();
            if (!createResult.data) throw new Error('expected review data');
            const reviewId = (createResult.data as Record<string, unknown>).id as string;
            expect(reviewId).toBeTruthy();
            const createdState = (createResult.data as Record<string, unknown>).moderationState;
            expect(createdState).toBe(ModerationStatusEnum.APPROVED);

            // Assert-3: listing rating recomputed (>0, reviewsCount=1)
            const venueAfter = await venueService.getById(adminActor, venueId, ctx);
            expect(venueAfter.error).toBeUndefined();
            expect(venueAfter.data).toBeDefined();
            if (!venueAfter.data) throw new Error('expected venue data');

            const rc = venueAfter.data.reviewsCount;
            const ar = venueAfter.data.averageRating;

            expect(rc, 'reviewsCount should be 1 after the review is published').toBe(1);
            expect(
                Number(ar),
                'averageRating should be > 0 after the review is published'
            ).toBeGreaterThan(0);

            // Act-2: admin rejects it, so the listing's rating drops the review again.
            const rejectResult = await reviewService.moderateReview(
                { id: reviewId, decision: ModerationStatusEnum.REJECTED },
                adminActor,
                ctx
            );
            expect(rejectResult.error).toBeUndefined();
            const venueRejected = await venueService.getById(adminActor, venueId, ctx);
            expect(venueRejected.data?.reviewsCount).toBe(0);
            expect(Number(venueRejected.data?.averageRating)).toBe(0);
        });
    });

    // -----------------------------------------------------------------------
    // T-8c: listForModeration filters reviews by moderation state.
    //
    // Regression (SPEC-259 Chrome smoke): the admin "Reseñas" moderation tab
    // showed "no pending reviews" because the list route 400'd on `?status=`.
    // The dedicated service method must filter by `moderationState` (NOT the
    // base adminList `status`/lifecycleState semantics) and require the
    // VENUE_MODERATE_REVIEW permission.
    // -----------------------------------------------------------------------

    it('T-8c: listForModeration filters by moderation state and enforces permission', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { venueId } = await seedVenue(tx, {
                publicationStatus: PublicationStatusEnum.PUBLISHED
            });
            const touristUserId = await seedTouristUser(tx);
            const touristActor = createTouristActor(touristUserId);
            const ctx: ServiceContext = { tx };

            // Arrange: a clean review is published at once (HOS-3116), so it never
            // enters the PENDING queue, which holds only reviews the filter held.
            const createResult = await reviewService.create(
                touristActor,
                { venueId, rating: { food: 5, service: 5, ambiance: 5, value: 5 }, title: 'Great' },
                ctx
            );
            expect(createResult.error).toBeUndefined();
            const reviewId = (createResult.data as Record<string, unknown>).id as string;

            // Act: list PENDING reviews as an admin moderator.
            const pendingResult = await reviewService.listForModeration(
                adminActor,
                { moderationState: ModerationStatusEnum.PENDING },
                ctx
            );

            // Assert: the published review is not in the PENDING queue.
            expect(pendingResult.error).toBeUndefined();
            const pendingIds = (pendingResult.data?.items ?? []).map(
                (r) => (r as Record<string, unknown>).id
            );
            expect(pendingIds).not.toContain(reviewId);

            // Act/Assert: filtering by APPROVED includes it.
            const approvedResult = await reviewService.listForModeration(
                adminActor,
                { moderationState: ModerationStatusEnum.APPROVED },
                ctx
            );
            expect(approvedResult.error).toBeUndefined();
            const approvedIds = (approvedResult.data?.items ?? []).map(
                (r) => (r as Record<string, unknown>).id
            );
            expect(approvedIds).toContain(reviewId);

            // Act/Assert: a non-moderator actor is forbidden.
            const forbidden = await reviewService.listForModeration(
                touristActor,
                { moderationState: ModerationStatusEnum.PENDING },
                ctx
            );
            expect(forbidden.error?.code).toBe('FORBIDDEN');

            // Arrange: a second review the filter held, forced to PENDING.
            const heldUserId = await seedTouristUser(tx);
            const heldResult = await reviewService.create(
                createTouristActor(heldUserId),
                {
                    venueId,
                    rating: { food: 2, service: 2, ambiance: 2, value: 2 },
                    title: 'Held for moderation'
                },
                ctx
            );
            expect(heldResult.error).toBeUndefined();
            const heldId = (heldResult.data as Record<string, unknown>).id as string;
            await venueReviewModel.update(
                { id: heldId },
                { moderationState: ModerationStatusEnum.PENDING },
                tx
            );

            // Assert: the held review is in the PENDING queue and not in APPROVED.
            const pendingAfter = await reviewService.listForModeration(
                adminActor,
                { moderationState: ModerationStatusEnum.PENDING },
                ctx
            );
            const pendingAfterIds = (pendingAfter.data?.items ?? []).map(
                (r) => (r as Record<string, unknown>).id
            );
            expect(pendingAfterIds).toContain(heldId);
            expect(pendingAfterIds).not.toContain(reviewId);
            const approvedAfter = await reviewService.listForModeration(
                adminActor,
                { moderationState: ModerationStatusEnum.APPROVED },
                ctx
            );
            const approvedAfterIds = (approvedAfter.data?.items ?? []).map(
                (r) => (r as Record<string, unknown>).id
            );
            expect(approvedAfterIds).not.toContain(heldId);
            expect(approvedAfterIds).toContain(reviewId);
        });
    });
});
