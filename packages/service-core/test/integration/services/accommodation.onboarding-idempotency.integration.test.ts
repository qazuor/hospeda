/**
 * HOS-2745: concurrent identical `createForOnboarding` calls create ONE draft.
 *
 * Prod saw 4 identical `POST /host-onboarding/start` inside one second create 4
 * drafts. Real transactions race here (committed seed rows, the service opens its
 * own transactions), so this exercises the per-owner advisory lock, not a mock.
 */
import {
    accommodations,
    and,
    destinations,
    eq,
    isNull,
    userRole,
    userRoleAudit,
    users
} from '@repo/db';
import { AccommodationTypeEnum } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { AccommodationService } from '../../../src/services/accommodation/accommodation.service';
import { createActor } from '../../factories/actorFactory';
import { createLoggerMock } from '../../utils/modelMockFactory';
import { closeServiceTestPool, getServiceTestDb, isServiceTestDbAvailable } from './helpers';

const dbAvailable = isServiceTestDbAvailable();
const ownerIds: string[] = [];
const destinationIds: string[] = [];

afterAll(async () => {
    if (dbAvailable) await closeServiceTestPool();
});

afterEach(async () => {
    if (!dbAvailable) return;
    const db = getServiceTestDb();
    for (const id of ownerIds.splice(0)) {
        await db.delete(accommodations).where(eq(accommodations.ownerId, id));
        await db.delete(userRoleAudit).where(eq(userRoleAudit.userId, id));
        await db.delete(userRole).where(eq(userRole.userId, id));
        await db.delete(users).where(eq(users.id, id));
    }
    for (const id of destinationIds.splice(0)) {
        await db.delete(destinations).where(eq(destinations.id, id));
    }
});

async function seedOwnerAndDestination(): Promise<{ ownerId: string; destinationId: string }> {
    const db = getServiceTestDb();
    const ownerId = crypto.randomUUID();
    const destinationId = crypto.randomUUID();
    const uid = crypto.randomUUID().slice(0, 8);
    await db.insert(users).values({
        id: ownerId,
        email: `onb-idem-${uid}@example.com`,
        displayName: 'Onboarding Idem',
        emailVerified: true,
        lifecycleState: 'ACTIVE'
    } as typeof users.$inferInsert);
    await db.insert(destinations).values({
        id: destinationId,
        slug: `onb-idem-dest-${uid}`,
        name: 'Onboarding Idem Destination',
        destinationType: 'CITY',
        level: 4,
        path: `/onb-idem/dest-${uid}`,
        summary: 'Onboarding idempotency destination summary',
        description: 'Onboarding idempotency destination description',
        location: {
            state: 'Entre Rios',
            country: 'Argentina',
            coordinates: { lat: '-32.48', long: '-58.23' }
        },
        media: {
            featuredImage: {
                moderationState: 'APPROVED',
                url: 'https://example.com/onb-idem-destination.jpg'
            }
        },
        lifecycleState: 'ACTIVE'
    } as typeof destinations.$inferInsert);
    ownerIds.push(ownerId);
    destinationIds.push(destinationId);
    return { ownerId, destinationId };
}

function draftInput(destinationId: string, name = 'Casa frente al rio') {
    return {
        name,
        summary: 'Una casa amplia con vista al rio Uruguay y mucho parque',
        type: AccommodationTypeEnum.CABIN,
        destinationId
    };
}

async function countDrafts(ownerId: string): Promise<number> {
    const rows = await getServiceTestDb()
        .select({ id: accommodations.id })
        .from(accommodations)
        .where(and(eq(accommodations.ownerId, ownerId), isNull(accommodations.deletedAt)));
    return rows.length;
}

describe.skipIf(!dbAvailable)('HOS-2745 createForOnboarding idempotency (real DB)', () => {
    it('should create exactly one draft for 4 concurrent identical requests', async () => {
        // Arrange
        const { ownerId, destinationId } = await seedOwnerAndDestination();
        const service = new AccommodationService({ logger: createLoggerMock() });
        const actor = createActor({ id: ownerId });

        // Act
        const results = await Promise.all(
            [1, 2, 3, 4].map(() => service.createForOnboarding(actor, draftInput(destinationId)))
        );

        // Assert
        for (const r of results) expect(r.error).toBeUndefined();
        const ids = new Set(results.map((r) => r.data?.accommodation.id));
        expect(ids.size).toBe(1);
        expect(results.filter((r) => r.data?.deduplicated === false)).toHaveLength(1);
        expect(await countDrafts(ownerId)).toBe(1);
    });

    it('should still create a second draft when the name differs', async () => {
        const { ownerId, destinationId } = await seedOwnerAndDestination();
        const service = new AccommodationService({ logger: createLoggerMock() });
        const actor = createActor({ id: ownerId });

        await service.createForOnboarding(actor, draftInput(destinationId, 'Casa uno'));
        await service.createForOnboarding(actor, draftInput(destinationId, 'Casa dos'));

        expect(await countDrafts(ownerId)).toBe(2);
    });

    it('should not dedupe an identical draft older than the window', async () => {
        const { ownerId, destinationId } = await seedOwnerAndDestination();
        const service = new AccommodationService({ logger: createLoggerMock() });
        const actor = createActor({ id: ownerId });
        const first = await service.createForOnboarding(actor, draftInput(destinationId));
        await getServiceTestDb()
            .update(accommodations)
            .set({ createdAt: new Date(Date.now() - 5 * 60_000) })
            .where(eq(accommodations.id, first.data?.accommodation.id as string));

        const second = await service.createForOnboarding(actor, draftInput(destinationId));

        expect(second.data?.deduplicated).toBe(false);
        expect(await countDrafts(ownerId)).toBe(2);
    });
});
