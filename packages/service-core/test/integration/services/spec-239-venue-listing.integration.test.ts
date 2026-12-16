/**
 * SPEC-239 — Cross-layer integration test for the venue listing
 * admin-sells lifecycle.
 *
 * ## Scope
 *
 * Asserts the full lifecycle from listing creation → owner assignment →
 * owner operational update → review moderation → rating recompute against a REAL ephemeral
 * PostgreSQL database.
 *
 * The former T-2 case (lead → admin-provisioned VENUE_OWNER via the
 * dedicated owner-provisioning service) was removed by HOS-693 §6.2 along
 * with that service itself — owners now grant themselves the role by
 * creating their own listing (HOS-687).
 *
 * ## Why real-DB
 *
 * Mocked unit tests cannot detect:
 * - Drizzle relations misconfigured in venue schemas.
 * - Rating recompute queries that only touch approved reviews.
 *  * - The UNIQUE constraint on `venue_reviews(userId, venueId)`.
 *
 * ## Harness
 *
 * Uses `withServiceTestTransaction` so every insert is rolled back after each
 * test, keeping the ephemeral DB clean between runs.
 *
 * @module spec-239-venue-listing.integration.test
 */

import { venueReviewModel } from '@repo/db';
import {
    ModerationStatusEnum,
    PermissionEnum,
    PriceRangeEnum,
    PublicationStatusEnum,
    RoleEnum,
    VenueTypeEnum
} from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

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

// ---------------------------------------------------------------------------
// DB availability guard — skips the whole suite when Docker is down.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Actor factories
// ---------------------------------------------------------------------------

/**
 * Creates a VENUE_OWNER actor with operational edit permissions.
 * The `id` must match the seeded user to satisfy ownership checks.
 *
 * @param userId - The UUID of the owner user row in the DB.
 * @returns Actor with VENUE_OWNER role and relevant permissions.
 */
function createListingOwnerActor(userId: string): Actor {
    return {
        id: userId,
        roles: [RoleEnum.VENUE_OWNER],
        // SPEC-253 D2=b: single VENUE_EDIT_OWN replaces 10 per-section perms
        permissions: [PermissionEnum.VENUE_EDIT_OWN]
    };
}

/**
 * Creates a tourist actor (any authenticated user) for review submission.
 *
 * @param userId - The UUID of the tourist user row in the DB.
 * @returns Actor with no specific listing permission.
 */
function createTouristActor(userId: string): Actor {
    return {
        id: userId,
        roles: [RoleEnum.USER],
        permissions: []
    };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Inserts a minimal user row and returns its ID (used for tourist actor). */
async function seedTouristUser(tx: import('@repo/db').DrizzleClient): Promise<string> {
    const { users } = await import('@repo/db');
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

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

describe('SPEC-239 — Venue listing admin-sells lifecycle (integration)', () => {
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

        // Seed a real admin user into the DB so FK constraints on
        // createdById / updatedById / moderatedById are satisfied.
        // This row is inserted at the DbClient level (outside any test transaction)
        // so it persists across all test transactions, and is deleted in afterAll.
        seededAdminId = crypto.randomUUID();
        const { users } = await import('@repo/db');
        await db.insert(users).values({
            id: seededAdminId,
            // slug: $defaultFn is client-side and may not fire at the top-level
            // db client (vs tx). Provide it explicitly to avoid NOT NULL violation.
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
        // Clean up the seeded admin user.
        if (seededAdminId) {
            const db = getServiceTestDb();
            const { users, eq } = await import('@repo/db');
            await db.delete(users).where(eq(users.id, seededAdminId));
        }
        await closeServiceTestPool();
    });

    // -----------------------------------------------------------------------
    // T-1: Admin creates venue listing (born DRAFT)
    // -----------------------------------------------------------------------

    it('T-1: admin creates a venue listing (born DRAFT)', async () => {
        await withServiceTestTransaction(async (tx) => {
            // Arrange: seed owner + destination
            const { ownerId, destinationId } = await seedVenue(tx);
            const ctx: ServiceContext = { tx };

            // Act: create via service using enum values and required non-null defaults.
            // venueAdminCreateInputSchema omits id/timestamps but keeps
            // averageRating, reviewsCount (they have schema defaults
            // but are still part of the required shape before omit).
            const result = await venueService.create(
                adminActor,
                {
                    name: 'La Parrilla Admin',
                    summary: 'Admin-created venue listing summary',
                    description: 'Admin-created venue listing for integration test suite.',
                    type: VenueTypeEnum.PARRILLA,
                    ownerId: ownerId as `${string}-${string}-${string}-${string}-${string}`,
                    destinationId:
                        destinationId as `${string}-${string}-${string}-${string}-${string}`,
                    averageRating: 0,
                    reviewsCount: 0
                },
                ctx
            );

            // Assert
            expect(result.error).toBeUndefined();
            expect(result.data).toBeDefined();
            if (!result.data) throw new Error('expected result.data to be populated');

            expect(result.data.name).toBe('La Parrilla Admin');
            expect(result.data.ownerId).toBe(ownerId);
            expect(result.data.destinationId).toBe(destinationId);
            // A listing is born DRAFT (V6.9b, HOS-1641): no create input sets
            // its publication state.
            expect(result.data.publicationStatus).toBe(PublicationStatusEnum.DRAFT);
        });
    });

    // -----------------------------------------------------------------------
    // T-3: Owner assigned to listing (via model-level update — ownerId is
    //      intentionally excluded from venueUpdateInputSchema as a
    //      server-managed field; admin ownership assignment uses the model).
    // -----------------------------------------------------------------------

    it('T-3: admin assigns owner to existing venue listing via model', async () => {
        await withServiceTestTransaction(async (tx) => {
            // Arrange: seed listing + a second user (the intended owner)
            const { ownerId: originalOwnerId, venueId } = await seedVenue(tx, {
                publicationStatus: PublicationStatusEnum.DRAFT
            });

            // Seed a new owner user
            const { users, venueModel } = await import('@repo/db');
            const newOwnerId = crypto.randomUUID();
            await tx.insert(users).values({
                id: newOwnerId,
                email: `new-owner-${newOwnerId.slice(0, 8)}@example.com`,
                displayName: 'New Listing Owner',
                emailVerified: true,
                lifecycleState: 'ACTIVE'
            } as typeof users.$inferInsert);

            // Act: assign owner at model level (service layer intentionally
            //      excludes ownerId from the update schema as a dedicated admin action)
            await venueModel.update({ id: venueId }, { ownerId: newOwnerId }, tx);

            // Read back via service to confirm
            const ctx: ServiceContext = { tx };
            const result = await venueService.getById(adminActor, venueId, ctx);

            // Assert
            expect(result.error).toBeUndefined();
            expect(result.data).toBeDefined();
            if (!result.data) throw new Error('expected result.data');
            expect(result.data.ownerId).toBe(newOwnerId);
            expect(result.data.ownerId).not.toBe(originalOwnerId);
        });
    });

    // -----------------------------------------------------------------------
    // T-6: Owner operational update (priceRange / menuUrl) — accepted
    // -----------------------------------------------------------------------

    it('T-6: owner can update operational fields (priceRange / menuUrl)', async () => {
        await withServiceTestTransaction(async (tx) => {
            // Arrange: seed listing that is PUBLISHED (owner can see it)
            const { ownerId, venueId } = await seedVenue(tx, {
                publicationStatus: PublicationStatusEnum.PUBLISHED
            });
            const ownerActor = createListingOwnerActor(ownerId);
            const ctx: ServiceContext = { tx };

            // Act: owner updates operational field
            const result = await venueService.updateOwn(
                venueId,
                {
                    priceRange: PriceRangeEnum.MID,
                    menuUrl: 'https://example.com/menu'
                },
                ownerActor,
                ctx
            );

            // Assert
            expect(result.error).toBeUndefined();
            expect(result.data).toBeDefined();
            if (!result.data) throw new Error('expected result.data');
            expect(result.data.priceRange).toBe('MID');
            expect(result.data.menuUrl).toBe('https://example.com/menu');
            // Identity fields remain untouched
            expect(result.data.ownerId).toBe(ownerId);
        });
    });

    // -----------------------------------------------------------------------
    // T-7: Owner update schema only allows operational fields — identity
    //      fields (name, slug, type, destinationId) are absent from
    //      venueOwnerUpdateInputSchema and are silently stripped at
    //      the Zod parse boundary inside updateOwn().
    //
    //      This test verifies that an owner update succeeds for an
    //      operational field and that the identity fields remain unchanged
    //      by reading back the entity via the admin path.
    // -----------------------------------------------------------------------

    it('T-7: owner update only touches operational fields; identity fields remain unchanged', async () => {
        await withServiceTestTransaction(async (tx) => {
            // Arrange
            const { ownerId, venueId } = await seedVenue(tx, {
                publicationStatus: PublicationStatusEnum.PUBLISHED
            });
            const ownerActor = createListingOwnerActor(ownerId);
            const ctx: ServiceContext = { tx };

            // Read the current name before the owner update
            const before = await venueService.getById(adminActor, venueId, ctx);
            const originalName = before.data?.name;
            const originalType = before.data?.type;
            expect(originalName).toBeTruthy();

            // Act: owner updates an operational field only
            const result = await venueService.updateOwn(
                venueId,
                { priceRange: PriceRangeEnum.HIGH },
                ownerActor,
                ctx
            );

            // Assert: update succeeds
            expect(result.error).toBeUndefined();
            expect(result.data).toBeDefined();
            if (!result.data) throw new Error('expected result.data');

            // Operational field updated
            expect(result.data.priceRange).toBe(PriceRangeEnum.HIGH);

            // Identity fields remain unchanged (venueOwnerUpdateInputSchema
            // intentionally excludes them — they are absent, not overwritten)
            expect(result.data.name).toBe(originalName);
            expect(result.data.type).toBe(originalType);
            expect(result.data.ownerId).toBe(ownerId);
        });
    });

    // -----------------------------------------------------------------------
    // T-8: Review submit (APPROVED at once, HOS-3116) → rating recompute → admin reject → recompute
    // -----------------------------------------------------------------------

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
                    overallRating: 4.5,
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
    // T-8b: Review WITHOUT the granular `rating` breakdown must succeed.
    //
    // Regression (SPEC-259 Chrome smoke): the `venue_reviews.rating` jsonb
    // column was NOT NULL with no default, but venueReviewCreateInputSchema
    // marks `rating` optional (a reviewer may submit only the scalar
    // `overallRating`). Submitting a rating-less review therefore violated the
    // NOT NULL constraint and surfaced as a 500. Migration 0023 drops NOT NULL
    // on the column; this test reproduces the failing path against the real DB.
    // T-8 above always sends a full breakdown, which is why it never caught it.
    // -----------------------------------------------------------------------

    it('T-8b: review without granular rating breakdown is created (published), no NOT NULL violation', async () => {
        await withServiceTestTransaction(async (tx) => {
            // Arrange: PUBLISHED listing + tourist reviewer
            const { venueId } = await seedVenue(tx, {
                publicationStatus: PublicationStatusEnum.PUBLISHED
            });
            const touristUserId = await seedTouristUser(tx);
            const touristActor = createTouristActor(touristUserId);
            const ctx: ServiceContext = { tx };

            // Act: submit a review with ONLY the required scalar rating —
            // no per-dimension `rating` object.
            const createResult = await reviewService.create(
                touristActor,
                {
                    venueId,
                    overallRating: 4,
                    title: 'Solid spot',
                    content: 'Tasty and reasonably priced, would return.'
                },
                ctx
            );

            // Assert: created successfully (no NOT NULL / 500), published at once (HOS-3116)
            expect(createResult.error).toBeUndefined();
            expect(createResult.data).toBeDefined();
            if (!createResult.data) throw new Error('expected review data');
            const data = createResult.data as Record<string, unknown>;
            expect(data.id).toBeTruthy();
            expect(data.moderationState).toBe(ModerationStatusEnum.APPROVED);
            // The breakdown is absent (null/undefined) — never an empty-object sentinel.
            expect(data.rating ?? null).toBeNull();
            // Effective per-review rating falls back to the scalar overallRating
            // (not 0) so the review never renders as ★0.0.
            expect(Number(data.averageRating)).toBe(4);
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
                { venueId, overallRating: 5, title: 'Great' },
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
                { venueId, overallRating: 2, title: 'Held for moderation' },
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
