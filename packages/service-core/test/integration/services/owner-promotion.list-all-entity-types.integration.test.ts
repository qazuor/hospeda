/**
 * HOS-2925 AC-13 - `OwnerPromotionService.list` with only `{ ownerId }` returns
 * the owner's promotions of EVERY entity type (the `list_promotions` assistant
 * tool relies on it), and never another owner's.
 *
 * Needs a real PostgreSQL (`HOSPEDA_TEST_DATABASE_URL`); skipped without one.
 */
import { ownerPromotions } from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OwnerPromotionService } from '../../../src/services/owner-promotion/ownerPromotion.service';
import type { ServiceContext } from '../../../src/types';
import { createActor } from '../../factories/actorFactory';
import { createLoggerMock } from '../../utils/modelMockFactory';
import {
    closeServiceTestPool,
    getServiceTestDb,
    isServiceTestDbAvailable,
    seedOwnerPromotion,
    withServiceTestTransaction
} from './helpers';

const dbAvailable = isServiceTestDbAvailable();

describe('HOS-2925 - OwnerPromotionService.list without entityType', () => {
    let service: OwnerPromotionService;

    beforeAll(() => {
        if (!dbAvailable) return;
        getServiceTestDb();
        service = new OwnerPromotionService({ logger: createLoggerMock() });
    });

    afterAll(async () => {
        if (!dbAvailable) return;
        await closeServiceTestPool();
    });

    it.skipIf(!dbAvailable)(
        'returns accommodation, owner-wide and venue rows of the owner, no deleted one and none of another owner',
        async () => {
            await withServiceTestTransaction(async (tx) => {
                // Arrange: one accommodation promotion per owner, plus a venue one for owner A
                const a = await seedOwnerPromotion(tx);
                const b = await seedOwnerPromotion(tx);
                const venueId = crypto.randomUUID();
                await tx.insert(ownerPromotions).values({
                    id: crypto.randomUUID(),
                    slug: `venue-promo-${crypto.randomUUID().slice(0, 8)}`,
                    ownerId: a.ownerId,
                    entityType: 'venue',
                    entityId: venueId,
                    title: 'Venue promo',
                    discountType: 'percentage',
                    discountValue: 10,
                    validFrom: new Date(),
                    lifecycleState: 'ACTIVE'
                } as typeof ownerPromotions.$inferInsert);
                // An owner-wide row (null entityId) and a soft-deleted one
                await tx.insert(ownerPromotions).values({
                    id: crypto.randomUUID(),
                    slug: `wide-promo-${crypto.randomUUID().slice(0, 8)}`,
                    ownerId: a.ownerId,
                    entityType: 'accommodation',
                    entityId: null,
                    title: 'Owner-wide promo',
                    discountType: 'percentage',
                    discountValue: 5,
                    validFrom: new Date(),
                    lifecycleState: 'ACTIVE'
                } as typeof ownerPromotions.$inferInsert);
                await tx.insert(ownerPromotions).values({
                    id: crypto.randomUUID(),
                    slug: `deleted-promo-${crypto.randomUUID().slice(0, 8)}`,
                    ownerId: a.ownerId,
                    entityType: 'venue',
                    entityId: venueId,
                    title: 'Deleted promo',
                    discountType: 'percentage',
                    discountValue: 5,
                    validFrom: new Date(),
                    lifecycleState: 'ACTIVE',
                    deletedAt: new Date()
                } as typeof ownerPromotions.$inferInsert);
                const actor = createActor({
                    id: a.ownerId,
                    permissions: [PermissionEnum.OWNER_PROMOTION_VIEW_OWN]
                });
                const ctx: ServiceContext = { tx };

                // Act
                const result = await service.list(
                    actor,
                    { page: 1, pageSize: 100, where: { ownerId: a.ownerId } },
                    ctx
                );

                // Assert
                expect(result.error).toBeUndefined();
                const items = result.data?.items ?? [];
                expect(items.map((item) => item.entityType).sort()).toEqual([
                    'accommodation',
                    'accommodation',
                    'venue'
                ]);
                expect(items.some((item) => item.entityId === null)).toBe(true);
                expect(items.some((item) => item.title === 'Deleted promo')).toBe(false);
                expect(items.every((item) => item.ownerId === a.ownerId)).toBe(true);
                expect(items.some((item) => item.ownerId === b.ownerId)).toBe(false);
            });
        }
    );
});
