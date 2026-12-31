/**
 * Integration tests for the admin inbox unread badge (HOS-4518).
 *
 * The route called the service with no scope, so the badge read 0 for every
 * actor. It now counts what the admin inbox lists: every conversation of the
 * platform for CONVERSATION_VIEW_ALL, the actor's own listings in every
 * vertical for CONVERSATION_VIEW_OWN. The real service and database are needed:
 * a mocked `getUnreadCount` cannot see which scope the query is built from.
 *
 * Endpoint: GET /api/v1/admin/conversations/unread-count
 */

import { randomUUID } from 'node:crypto';
import { conversations, ExperienceModel, getDb, VenueModel } from '@repo/db';
import { PermissionEnum, PublicationStatusEnum } from '@repo/schemas';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { clearCache } from '../../../src/middlewares/cache';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import { buildMockActorHeaders, createMockActorUser } from '../helpers/mock-actor';
import {
    type SeededPublicAccommodation,
    seedPublicAccommodation
} from '../helpers/seed-public-accommodation';

const COUNT_URL = '/api/v1/admin/conversations/unread-count';
const AT = new Date('2026-01-01T00:00:00Z');

/** Seeds a published venue and experience of the accommodation's owner. */
async function seedVenueAndExperience(accommodation: SeededPublicAccommodation): Promise<{
    readonly venueId: string;
    readonly experienceId: string;
}> {
    const common = {
        name: 'Admin unread listing',
        summary: 'A complete listing summary',
        description: 'A complete listing description for the admin unread tests.',
        ownerId: accommodation.ownerId,
        createdById: accommodation.ownerId,
        destinationId: accommodation.destinationId,
        publicationStatus: PublicationStatusEnum.PUBLISHED,
        contactInfo: { workPhone: '+541100000000' }
    };
    const venue = await new VenueModel().create(
        {
            ...common,
            slug: `admin-unread-${randomUUID()}`,
            type: 'RESTAURANT',
            businessLines: ['food'],
            priceRange: 'MID'
        } as never,
        getDb()
    );
    const experience = await new ExperienceModel().create(
        {
            ...common,
            slug: `admin-unread-${randomUUID()}`,
            type: 'EXCURSION',
            priceFrom: 1000
        } as never,
        getDb()
    );
    return { venueId: venue.id, experienceId: experience.id };
}

/** Inserts one conversation on a listing, unread by its owner unless told otherwise. */
async function seedConversation(input: {
    readonly column: 'accommodationId' | 'venueId' | 'experienceId';
    readonly listingId: string;
    readonly status?: 'PENDING_OWNER' | 'PENDING_VERIFICATION';
    readonly readByOwner?: boolean;
    readonly deleted?: boolean;
}): Promise<void> {
    await getDb()
        .insert(conversations)
        .values({
            [input.column]: input.listingId,
            anonymousName: 'Unread Guest',
            anonymousEmail: `admin-unread-${randomUUID()}@example.test`,
            anonymousEmailVerified: true,
            status: input.status ?? 'PENDING_OWNER',
            lastActivityAt: AT,
            lastGuestMessageAt: AT,
            ...(input.readByOwner ? { lastReadAtByOwner: new Date('2026-01-02T00:00:00Z') } : {}),
            ...(input.deleted ? { deletedAt: new Date() } : {})
        });
}

describe('admin inbox unread badge (HOS-4518)', () => {
    let app: ReturnType<typeof initApp>;
    let accommodation: SeededPublicAccommodation;

    beforeAll(async () => {
        await testDb.setup();
        validateApiEnv();
        app = initApp();
    });

    beforeEach(async () => {
        await testDb.clean();
        clearCache();
        accommodation = await seedPublicAccommodation();
    });

    afterAll(async () => {
        await testDb.teardown();
    });

    const headersFor = (actorId: string, permissions: PermissionEnum[]) =>
        buildMockActorHeaders({
            actorId,
            permissions: [PermissionEnum.ACCESS_PANEL_ADMIN, ...permissions]
        });

    const badgeCount = async (headers: Record<string, string>) => {
        const res = await app.request(COUNT_URL, { method: 'GET', headers });
        expect(res.status).toBe(200);
        const body = (await res.json()) as { data: { count: number } };
        return body.data.count;
    };

    it('counts the unread conversations of the whole platform for VIEW_ALL staff', async () => {
        // Arrange: three unread inquiries on another person's listings, one per vertical.
        const { venueId, experienceId } = await seedVenueAndExperience(accommodation);
        await seedConversation({ column: 'accommodationId', listingId: accommodation.id });
        await seedConversation({ column: 'venueId', listingId: venueId });
        await seedConversation({ column: 'experienceId', listingId: experienceId });
        const staff = await createMockActorUser({ label: 'admin-unread-staff' });

        // Act + Assert: the badge read 0 before HOS-4518. Real staff holds
        // VIEW_OWN too and owns nothing, so VIEW_ALL has to win.
        expect(await badgeCount(headersFor(staff.id, [PermissionEnum.CONVERSATION_VIEW_ALL]))).toBe(
            3
        );
        expect(
            await badgeCount(
                headersFor(staff.id, [
                    PermissionEnum.CONVERSATION_VIEW_OWN,
                    PermissionEnum.CONVERSATION_VIEW_ALL
                ])
            )
        ).toBe(3);
    });

    it('leaves out read, unverified and deleted conversations', async () => {
        // Arrange
        await seedConversation({ column: 'accommodationId', listingId: accommodation.id });
        await seedConversation({
            column: 'accommodationId',
            listingId: accommodation.id,
            readByOwner: true
        });
        await seedConversation({
            column: 'accommodationId',
            listingId: accommodation.id,
            status: 'PENDING_VERIFICATION'
        });
        await seedConversation({
            column: 'accommodationId',
            listingId: accommodation.id,
            deleted: true
        });
        const staff = await createMockActorUser({ label: 'admin-unread-filters' });

        // Act + Assert
        expect(await badgeCount(headersFor(staff.id, [PermissionEnum.CONVERSATION_VIEW_ALL]))).toBe(
            1
        );
    });

    it('scopes a VIEW_OWN actor to its own listings in every vertical', async () => {
        // Arrange
        const { venueId, experienceId } = await seedVenueAndExperience(accommodation);
        await seedConversation({ column: 'accommodationId', listingId: accommodation.id });
        await seedConversation({ column: 'venueId', listingId: venueId });
        await seedConversation({ column: 'experienceId', listingId: experienceId });
        const stranger = await createMockActorUser({ label: 'admin-unread-stranger' });

        // Act + Assert
        expect(
            await badgeCount(
                headersFor(accommodation.ownerId, [PermissionEnum.CONVERSATION_VIEW_OWN])
            )
        ).toBe(3);
        expect(
            await badgeCount(headersFor(stranger.id, [PermissionEnum.CONVERSATION_VIEW_OWN]))
        ).toBe(0);
    });

    it('refuses an actor with no conversation view permission', async () => {
        // Arrange
        const staff = await createMockActorUser({ label: 'admin-unread-none' });

        // Act
        const res = await app.request(COUNT_URL, {
            method: 'GET',
            headers: headersFor(staff.id, [])
        });

        // Assert
        expect(res.status).toBe(403);
    });
});
