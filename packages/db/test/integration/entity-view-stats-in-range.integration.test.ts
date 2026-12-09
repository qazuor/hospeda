/**
 * @file entity-view-stats-in-range.integration.test.ts
 * @description Integration tests for `EntityViewModel.getStatsForEntitiesInRange`
 * against a real PostgreSQL instance (HOS-2371).
 *
 * The aggregation is SQL (`DISTINCT (visitor, 30-minute bucket)` over a
 * half-open range), so only a real database can prove the borders and the
 * de-duplication. Each case runs inside a rolled-back transaction.
 */

import { randomUUID } from 'node:crypto';
import { EntityTypeEnum } from '@repo/schemas';
import { getLocalDayWindow, getUtcInstantForLocalMidnight } from '@repo/utils';
import { afterAll, describe, expect, it } from 'vitest';
import { EntityViewModel } from '../../src/models/entity-view/entity-view.model';
import { entityViews } from '../../src/schemas/entity-view/entity_view.dbschema';
import type { DrizzleClient } from '../../src/types';
import { closeTestPool, withTestTransaction } from './helpers';

/** Gate on the ephemeral database provisioned by `pnpm test:integration`. */
const DB_AVAILABLE = Boolean(process.env.HOSPEDA_TEST_DATABASE_URL);

const model = new EntityViewModel();

// Argentina local days 2026-11-10 and 2026-11-11 (UTC-3), end exclusive.
const FROM = new Date('2026-11-10T03:00:00.000Z');
const TO_EXCLUSIVE = new Date('2026-11-12T03:00:00.000Z');

/** Inserts one view of `entityId`. */
async function view(
    tx: DrizzleClient,
    entityId: string,
    visitorHash: string,
    viewedAt: string
): Promise<void> {
    await tx.insert(entityViews).values({
        entityType: EntityTypeEnum.ACCOMMODATION,
        entityId,
        visitorHash,
        isAuthenticated: false,
        viewedAt: new Date(viewedAt)
    });
}

/** Stats of one entity over the fixed range. */
async function statsOf(tx: DrizzleClient, entityId: string) {
    const rows = await model.getStatsForEntitiesInRange(
        {
            entityType: EntityTypeEnum.ACCOMMODATION,
            entityIds: [entityId],
            from: FROM,
            toExclusive: TO_EXCLUSIVE
        },
        tx
    );
    return rows.find((row) => row.entityId === entityId);
}

describe.skipIf(!DB_AVAILABLE)('EntityViewModel.getStatsForEntitiesInRange (integration)', () => {
    afterAll(async () => {
        await closeTestPool();
    });

    it('counts a view exactly at `from` and leaves out one exactly at `toExclusive`', async () => {
        await withTestTransaction(async (tx) => {
            // Arrange
            const id = randomUUID();
            await view(tx, id, 'a', '2026-11-10T03:00:00.000Z');
            await view(tx, id, 'b', '2026-11-12T02:59:59.999Z');
            await view(tx, id, 'c', '2026-11-12T03:00:00.000Z');
            await view(tx, id, 'd', '2026-11-10T02:59:59.999Z');

            // Act
            const stats = await statsOf(tx, id);

            // Assert
            expect(stats).toEqual({ entityId: id, unique: 2, total: 2 });
        });
    });

    it('collapses repeat views of one visitor inside a 30-minute bucket', async () => {
        await withTestTransaction(async (tx) => {
            // Arrange: 12:00 and 12:20 UTC share a bucket; 12:30 starts the next one.
            const id = randomUUID();
            await view(tx, id, 'a', '2026-11-10T12:00:00.000Z');
            await view(tx, id, 'a', '2026-11-10T12:20:00.000Z');
            await view(tx, id, 'a', '2026-11-10T12:30:00.000Z');

            // Act
            const stats = await statsOf(tx, id);

            // Assert
            expect(stats).toEqual({ entityId: id, unique: 1, total: 2 });
        });
    });

    it('counts a visitor once across the local midnight inside the range', async () => {
        await withTestTransaction(async (tx) => {
            // Arrange: local midnight of 2026-11-11 is 03:00 UTC; 02:40 UTC and 02:55 UTC
            // fall in one bucket on the 10th, 03:05 UTC on the 11th is the next bucket.
            const id = randomUUID();
            await view(tx, id, 'a', '2026-11-11T02:40:00.000Z');
            await view(tx, id, 'a', '2026-11-11T02:55:00.000Z');
            await view(tx, id, 'a', '2026-11-11T03:05:00.000Z');

            // Act
            const stats = await statsOf(tx, id);

            // Assert: one visitor, two buckets over the whole range (not 3, not per-day sums).
            expect(stats).toEqual({ entityId: id, unique: 1, total: 2 });
        });
    });

    it('omits entities without views in the range and short-circuits an empty id list', async () => {
        await withTestTransaction(async (tx) => {
            // Arrange
            const id = randomUUID();

            // Act
            const none = await statsOf(tx, id);
            const empty = await model.getStatsForEntitiesInRange(
                {
                    entityType: EntityTypeEnum.ACCOMMODATION,
                    entityIds: [],
                    from: FROM,
                    toExclusive: TO_EXCLUSIVE
                },
                tx
            );

            // Assert
            expect(none).toBeUndefined();
            expect(empty).toEqual([]);
        });
    });

    it('matches the sum of the daily series over the same 7 local days (AC-12 parity)', async () => {
        await withTestTransaction(async (tx) => {
            // Arrange: views 5 minutes either side of every local midnight (the 02:55Z / 03:05Z
            // pair), plus mid-day, from several visitors, across the 7 local days ending today.
            const id = randomUUID();
            const { windowStart, dates } = getLocalDayWindow({ windowDays: 7 });
            const now = Date.now();
            const minute = 60_000;
            const at: Date[] = [];
            for (let day = 0; day < dates.length; day += 1) {
                const midnight = windowStart.getTime() + day * 86_400_000;
                at.push(
                    new Date(midnight - 5 * minute),
                    new Date(midnight + 5 * minute),
                    new Date(midnight + 12 * 60 * minute)
                );
            }
            const past = at.filter((instant) => instant.getTime() >= windowStart.getTime());
            for (const [index, instant] of past.entries()) {
                if (instant.getTime() > now) continue;
                await view(tx, id, `v${index % 3}`, instant.toISOString());
                // The same visitor again 10 minutes later: collapses inside one bucket.
                await view(
                    tx,
                    id,
                    `v${index % 3}`,
                    new Date(instant.getTime() + 10 * minute).toISOString()
                );
            }
            const lastDate = dates[dates.length - 1] ?? '';
            const nextDay = new Date(
                Date.UTC(
                    Number(lastDate.slice(0, 4)),
                    Number(lastDate.slice(5, 7)) - 1,
                    Number(lastDate.slice(8, 10)) + 1
                )
            )
                .toISOString()
                .slice(0, 10);

            // Act
            const [range] = await model.getStatsForEntitiesInRange(
                {
                    entityType: EntityTypeEnum.ACCOMMODATION,
                    entityIds: [id],
                    from: windowStart,
                    toExclusive: getUtcInstantForLocalMidnight({ date: nextDay })
                },
                tx
            );
            const series = await model.getDailySeriesForEntityIds(
                { entityType: EntityTypeEnum.ACCOMMODATION, windowDays: 7, entityIds: [id] },
                tx
            );

            // Assert
            const seriesTotal = series.reduce((sum, row) => sum + Number(row.total), 0);
            expect(seriesTotal).toBeGreaterThan(0);
            expect(range?.total).toBe(seriesTotal);
        });
    });
});
