/**
 * Integration tests for the owner's unread-messages count (HOS-4517).
 *
 * Both routes run the count as a system actor and name the owner in `actorId`,
 * so the real service and the real database are needed: a mocked
 * `getUnreadCount` cannot see which id the listing scope is built from.
 *
 * Endpoints:
 *   GET /api/v1/protected/conversations/owner/unread-count
 *   GET /api/v1/protected/users/me/pending
 */

import { randomUUID } from 'node:crypto';
import { conversations, ExperienceModel, eq, experiences, getDb, VenueModel } from '@repo/db';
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

const COUNT_URL = '/api/v1/protected/conversations/owner/unread-count';
const PENDING_URL = '/api/v1/protected/users/me/pending';
const VERTICALS = ['accommodation', 'venue', 'experience'] as const;

type Vertical = (typeof VERTICALS)[number];

/** Seeds one published listing of the vertical and returns its id. */
async function seedListing(input: {
    readonly vertical: Vertical;
    readonly accommodation: SeededPublicAccommodation;
}): Promise<string> {
    const { vertical, accommodation } = input;
    if (vertical === 'accommodation') return accommodation.id;
    const common = {
        name: 'Unread count listing',
        slug: `unread-${randomUUID()}`,
        summary: 'A complete listing summary',
        description: 'A complete listing description for the unread count tests.',
        ownerId: accommodation.ownerId,
        createdById: accommodation.ownerId,
        destinationId: accommodation.destinationId,
        publicationStatus: PublicationStatusEnum.PUBLISHED,
        contactInfo: { workPhone: '+541100000000' }
    };
    if (vertical === 'venue') {
        const venue = await new VenueModel().create(
            {
                ...common,
                type: 'RESTAURANT',
                businessLines: ['food'],
                priceRange: 'MID'
            } as never,
            getDb()
        );
        return venue.id;
    }
    const experience = await new ExperienceModel().create(
        { ...common, type: 'EXCURSION', priceFrom: 1000 } as never,
        getDb()
    );
    return experience.id;
}

/** Inserts a conversation holding one guest message the owner never read. */
async function seedUnread(input: {
    readonly vertical: Vertical;
    readonly listingId: string;
}): Promise<void> {
    const at = new Date('2026-01-01T00:00:00Z');
    await getDb()
        .insert(conversations)
        .values({
            [`${input.vertical}Id`]: input.listingId,
            anonymousName: 'Unread Guest',
            anonymousEmail: `unread-${randomUUID()}@example.test`,
            anonymousEmailVerified: true,
            status: 'PENDING_OWNER',
            lastActivityAt: at,
            lastGuestMessageAt: at
        });
}

describe('owner unread-messages count (HOS-4517)', () => {
    let app: ReturnType<typeof initApp>;
    let accommodation: SeededPublicAccommodation;
    let ownerHeaders: Record<string, string>;

    beforeAll(async () => {
        await testDb.setup();
        validateApiEnv();
        app = initApp();
    });

    beforeEach(async () => {
        await testDb.clean();
        clearCache();
        accommodation = await seedPublicAccommodation();
        ownerHeaders = buildMockActorHeaders({
            actorId: accommodation.ownerId,
            permissions: [PermissionEnum.CONVERSATION_VIEW_OWN]
        });
    });

    afterAll(async () => {
        await testDb.teardown();
    });

    const badgeCount = async (headers: Record<string, string>) => {
        const res = await app.request(COUNT_URL, { method: 'GET', headers });
        expect(res.status).toBe(200);
        const body = (await res.json()) as { data: { count: number } };
        return body.data.count;
    };

    const pendingCount = async (headers: Record<string, string>) => {
        const res = await app.request(PENDING_URL, { method: 'GET', headers });
        expect(res.status).toBe(200);
        const body = (await res.json()) as {
            data: { items: Array<{ kind: string; count: number }> };
        };
        return body.data.items.find((item) => item.kind === 'owner_unread_messages')?.count ?? 0;
    };

    it.each(VERTICALS)('counts an unread %s inquiry for its owner', async (vertical) => {
        // Arrange
        const listingId = await seedListing({ vertical, accommodation });
        await seedUnread({ vertical, listingId });

        // Act + Assert
        expect(await badgeCount(ownerHeaders)).toBe(1);
        expect(await pendingCount(ownerHeaders)).toBe(1);
    });

    it.each(VERTICALS)('does not count an unread %s inquiry of another owner', async (vertical) => {
        // Arrange
        const listingId = await seedListing({ vertical, accommodation });
        await seedUnread({ vertical, listingId });
        const stranger = await createMockActorUser({ label: 'unread-count-stranger' });
        const strangerHeaders = buildMockActorHeaders({
            actorId: stranger.id,
            permissions: [PermissionEnum.CONVERSATION_VIEW_OWN]
        });

        // Act + Assert
        expect(await badgeCount(strangerHeaders)).toBe(0);
        expect(await pendingCount(strangerHeaders)).toBe(0);
    });

    it('does not count the unread inquiry of a deleted listing (HOS-3109)', async () => {
        // Arrange
        const listingId = await seedListing({ vertical: 'experience', accommodation });
        await seedUnread({ vertical: 'experience', listingId });
        await getDb()
            .update(experiences)
            .set({ deletedAt: new Date() })
            .where(eq(experiences.id, listingId));

        // Act + Assert
        expect(await badgeCount(ownerHeaders)).toBe(0);
        expect(await pendingCount(ownerHeaders)).toBe(0);
    });
});
