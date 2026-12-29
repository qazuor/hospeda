import { ownerPromotions, users, venues } from '@repo/db';
import { OwnerPromotionAdminSchema, PermissionEnum } from '@repo/schemas';
import { eq } from 'drizzle-orm';
import { afterAll, expect, it, vi } from 'vitest';
import { OwnerPromotionService } from '../../../src/services/owner-promotion/ownerPromotion.service';
import { createActor } from '../../factories/actorFactory';
import { createLoggerMock } from '../../utils/modelMockFactory';
import {
    closeServiceTestPool,
    seedExperience,
    seedOwnerPromotion,
    seedVenue,
    withServiceTestTransaction
} from './helpers';

afterAll(closeServiceTestPool);

it('resolves admin promotion names in batches from PostgreSQL', async () => {
    await withServiceTestTransaction(async (tx) => {
        const accommodation = await seedOwnerPromotion(tx);
        const venue = await seedVenue(tx);
        const deletedVenue = await seedVenue(tx);
        const experience = await seedExperience(tx);
        const deletedAt = new Date();
        await tx
            .update(users)
            .set({ displayName: '  Ana del Río  ' })
            .where(eq(users.id, accommodation.ownerId));
        await tx
            .update(users)
            .set({ displayName: null, firstName: null, lastName: null })
            .where(eq(users.id, venue.ownerId));
        await tx
            .update(users)
            .set({ displayName: 'Deleted owner', deletedAt })
            .where(eq(users.id, deletedVenue.ownerId));
        await tx
            .update(users)
            .set({ displayName: null, firstName: 'Luz', lastName: 'Paz' })
            .where(eq(users.id, experience.ownerId));
        await tx.update(venues).set({ deletedAt }).where(eq(venues.id, deletedVenue.venueId));

        const cases = [
            {
                entityType: 'venue',
                entityId: venue.venueId,
                ownerId: venue.ownerId,
                names: { ownerExists: true, ownerName: null, entityName: 'La Parrilla de Prueba' }
            },
            {
                entityType: 'venue',
                entityId: deletedVenue.venueId,
                ownerId: deletedVenue.ownerId,
                names: { ownerExists: false, ownerName: null, entityName: null }
            },
            {
                entityType: 'experience',
                entityId: experience.experienceId,
                ownerId: experience.ownerId,
                names: { ownerExists: true, ownerName: 'Luz Paz', entityName: 'Kayak de Prueba' }
            },
            {
                entityType: 'accommodation',
                entityId: null,
                ownerId: accommodation.ownerId,
                names: { ownerExists: true, ownerName: 'Ana del Río', entityName: null }
            },
            {
                entityType: 'experience',
                entityId: crypto.randomUUID(),
                ownerId: experience.ownerId,
                names: { ownerExists: true, ownerName: 'Luz Paz', entityName: null }
            }
        ] as const;
        const inserts = cases.map(({ names, ...target }) => {
            const id = crypto.randomUUID();
            return {
                names,
                row: {
                    ...target,
                    id,
                    slug: `promo-${id}`,
                    title: 'Test promotion',
                    discountType: 'percentage' as const,
                    discountValue: 10,
                    validFrom: new Date()
                }
            };
        });
        await tx.insert(ownerPromotions).values(inserts.map(({ row }) => row));

        const actor = createActor({
            id: accommodation.ownerId,
            permissions: [
                PermissionEnum.ACCESS_PANEL_ADMIN,
                PermissionEnum.OWNER_PROMOTION_VIEW,
                PermissionEnum.OWNER_PROMOTION_VIEW_ANY
            ]
        });
        const service = new OwnerPromotionService({ logger: createLoggerMock() });
        const select = vi.spyOn(tx, 'select');
        const result = await service.adminList(actor, { page: 1, pageSize: 100 }, { tx });
        expect(result.error).toBeUndefined();
        const nameFields = OwnerPromotionAdminSchema.pick({
            entityName: true,
            ownerName: true,
            ownerExists: true
        });
        for (const { row, names } of inserts) {
            const item = result.data?.items.find(({ id }) => id === row.id);
            expect(item).toMatchObject({ entityId: row.entityId, ...names });
            expect(nameFields.parse(item)).toEqual(names);
        }
        expect(result.data?.items.find(({ id }) => id === accommodation.promotionId)).toMatchObject(
            {
                ownerExists: true,
                ownerName: 'Ana del Río',
                entityName: 'Seed Accommodation'
            }
        );
        // The relational list query does not use select(); the count selects an
        // explicit projection. The four unprojected selects resolve the names.
        expect(select.mock.calls.filter(([projection]) => projection === undefined)).toHaveLength(
            4
        );
    });
});
