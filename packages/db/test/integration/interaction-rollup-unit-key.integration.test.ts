/**
 * Integration test: interactions and their monthly rollups per unit group (HOS-4015).
 *
 * `unit_group_id` has no foreign key, so deleting a group cannot lower the totals of its
 * listing (AC-13.6), and the new rollup key separates groups while the upsert in
 * production keeps using the old one.
 */
import { eq, sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { EntityInteractionModel } from '../../src/models/entity-interaction/entity-interaction.model.ts';
import {
    accommodationUnitGroups,
    entityInteractionMonthlyRollups,
    entityInteractions
} from '../../src/schemas/index.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { dropLegacyUnitUniques } from './helpers/drop-legacy-unit-uniques.ts';
import { closeTestPool, withTestTransaction } from './helpers.ts';
import {
    expectViolation,
    seedGroup,
    seedListing,
    seedOwner
} from './support/accommodation-units.ts';

const UNIQUE = '23505';
const NEW_KEY = 'entityInteractionMonthlyRollups_unitGroup_key_uq';
const AUG_10 = new Date('2026-08-10T12:00:00.000Z');
/** Mid-month: the rollup is a month-to-date snapshot, so a second run rewrites it. */
const AUG_20 = new Date('2026-08-20T12:00:00.000Z');

afterAll(async () => {
    await closeTestPool();
});

/** A complex with two groups. */
async function seedGroups(db: DrizzleClient) {
    const owner = await seedOwner({ db });
    const accommodationId = await seedListing({ db, owner });
    return {
        accommodationId,
        groupA: await seedGroup({ db, accommodationId, name: 'A' }),
        groupB: await seedGroup({ db, accommodationId, name: 'B' })
    };
}

/** One rollup row of August 2026. */
function rollup({
    entityId,
    unitGroupId = null,
    total = 1
}: {
    readonly entityId: string;
    readonly unitGroupId?: string | null;
    readonly total?: number;
}) {
    return {
        entityType: 'ACCOMMODATION' as const,
        entityId,
        kind: 'PHONE_CLICK' as const,
        month: '2026-08-01',
        unitGroupId,
        total,
        uniqueVisitors: total
    };
}

/** One interaction of 2026-08-10. */
function interaction({
    entityId,
    visitorHash,
    unitGroupId = null
}: {
    readonly entityId: string;
    readonly visitorHash: string;
    readonly unitGroupId?: string | null;
}) {
    return {
        entityType: 'ACCOMMODATION' as const,
        entityId,
        kind: 'PHONE_CLICK' as const,
        visitorHash,
        unitGroupId,
        occurredAt: AUG_10
    };
}

describe('interactions per unit group (HOS-4015)', () => {
    it('AC-13.6: deleting a group does not touch its interactions nor lower the totals', async () => {
        await withTestTransaction(async (tx) => {
            await dropLegacyUnitUniques({ db: tx });
            const { accommodationId: entityId, groupA, groupB } = await seedGroups(tx);
            await tx
                .insert(entityInteractions)
                .values([
                    interaction({ entityId, visitorHash: 'a', unitGroupId: groupA }),
                    interaction({ entityId, visitorHash: 'b', unitGroupId: groupB }),
                    interaction({ entityId, visitorHash: 'c' })
                ]);
            await tx
                .insert(entityInteractionMonthlyRollups)
                .values([
                    rollup({ entityId, unitGroupId: groupA, total: 5 }),
                    rollup({ entityId, unitGroupId: groupB, total: 3 }),
                    rollup({ entityId, total: 2 })
                ]);
            const read = async () => ({
                interactions: await tx
                    .select()
                    .from(entityInteractions)
                    .where(eq(entityInteractions.entityId, entityId))
                    .orderBy(entityInteractions.id),
                rollups: await tx
                    .select()
                    .from(entityInteractionMonthlyRollups)
                    .where(eq(entityInteractionMonthlyRollups.entityId, entityId))
                    .orderBy(entityInteractionMonthlyRollups.id)
            });
            const before = await read();

            const deleted = await tx
                .delete(accommodationUnitGroups)
                .where(eq(accommodationUnitGroups.id, groupA))
                .returning();

            expect(deleted).toHaveLength(1);
            const after = await read();
            expect(after).toEqual(before);
            expect(after.interactions).toHaveLength(3);
            expect(after.rollups.reduce((sum, row) => sum + row.total, 0)).toBe(10);
        });
    });

    it('separates the groups of a month, and collides on a repeated one', async () => {
        await withTestTransaction(async (tx) => {
            await dropLegacyUnitUniques({ db: tx });
            const { accommodationId: entityId, groupA, groupB } = await seedGroups(tx);
            for (const unitGroupId of [groupA, groupB, null]) {
                const row = rollup({ entityId, unitGroupId });
                await tx.insert(entityInteractionMonthlyRollups).values(row);
                await expectViolation({
                    tx,
                    code: UNIQUE,
                    constraint: NEW_KEY,
                    run: (db) => db.insert(entityInteractionMonthlyRollups).values(row)
                });
            }
        });
    });

    it('still collides without a group while the old key exists', async () => {
        await withTestTransaction(async (tx) => {
            const { accommodationId: entityId } = await seedGroups(tx);
            await tx.insert(entityInteractionMonthlyRollups).values(rollup({ entityId }));
            await expectViolation({
                tx,
                code: UNIQUE,
                constraint: 'entityInteractionMonthlyRollups_key_uq',
                run: (db) => db.insert(entityInteractionMonthlyRollups).values(rollup({ entityId }))
            });
        });
    });

    it('runs rollUpMonth twice over one month with both keys, without duplicating', async () => {
        await withTestTransaction(async (tx) => {
            const { accommodationId: entityId } = await seedGroups(tx);
            const model = new EntityInteractionModel();
            await tx
                .insert(entityInteractions)
                .values([
                    interaction({ entityId, visitorHash: 'a' }),
                    interaction({ entityId, visitorHash: 'b' })
                ]);
            const read = async () =>
                (
                    await tx.execute<{ total: number; unit_group_id: string | null }>(sql`
                        SELECT total, unit_group_id FROM entity_interaction_monthly_rollups
                        WHERE entity_id = ${entityId}`)
                ).rows;

            await model.rollUpMonth({ month: AUG_10, now: AUG_20 }, tx);
            expect(await read()).toEqual([{ total: 2, unit_group_id: null }]);
            await model.rollUpMonth({ month: AUG_10, now: AUG_20 }, tx);
            expect(await read()).toEqual([{ total: 2, unit_group_id: null }]);
        });
    });
});
