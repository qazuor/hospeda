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

import {
    PermissionEnum,
    PriceRangeEnum,
    PublicationStatusEnum,
    RoleEnum,
    VenueTypeEnum
} from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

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

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

describe('SPEC-239 — Venue listing admin-sells lifecycle (integration)', () => {
    let venueService: VenueService;
    let adminActor: Actor;
    /** DB-backed super-admin user ID (seeded in beforeAll, cleaned up in afterAll). */
    let seededAdminId: string;

    beforeAll(async () => {
        const db = getServiceTestDb();
        const loggerConfig = { logger: createLoggerMock() };
        venueService = new VenueService(loggerConfig);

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
});
