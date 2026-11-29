/**
 * HOS-2674 D-2/D-2b against a real database: every AI usage bucket (daily and
 * monthly) is an Argentina calendar bucket, so the last 3 hours of a month
 * (UTC already on the 1st) stay inside the month they belong to.
 */

import { getDailyUsage, getMonthlyUsage, getUsageByFeature } from '@repo/ai-core';
import { aiUsage, getDb } from '@repo/db';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import { createMockActorUser } from '../helpers/mock-actor';

describe('HOS-2674 — AI usage buckets are Argentina days and months (real DB)', () => {
    let ownerId: string;

    beforeAll(async () => {
        await testDb.setup();
        await testDb.clean();
        validateApiEnv();
    });

    beforeEach(async () => {
        ownerId = (await createMockActorUser({ label: 'owner' })).id;
    });

    afterEach(async () => {
        await testDb.clean();
    });

    afterAll(async () => {
        await testDb.teardown();
    });

    const seedAt = async (iso: string, n = 1) => {
        for (let i = 0; i < n; i++) {
            await getDb()
                .insert(aiUsage)
                .values({
                    userId: ownerId,
                    feature: 'chat',
                    provider: 'stub',
                    model: 'stub-model',
                    tokensIn: 1,
                    tokensOut: 1,
                    costEstimateMicroUsd: 1,
                    latencyMs: 1,
                    status: 'success',
                    createdAt: new Date(iso)
                });
        }
    };

    it('counts 23:30 Argentina on the last day in that day, so sum(daily) equals the monthly total', async () => {
        // Arrange: 23:30 Argentina on 30 June is 02:30Z on 1 July.
        await seedAt('2026-06-01T03:30:00.000Z', 2); // 00:30 Argentina, 1 June
        await seedAt('2026-06-15T12:00:00.000Z', 3);
        await seedAt('2026-07-01T02:30:00.000Z', 4); // 23:30 Argentina, 30 June
        await seedAt('2026-07-01T03:30:00.000Z', 5); // July, outside the window

        // Act
        const daily = await getDailyUsage({ year: 2026, month: 6 });
        const byFeature = await getUsageByFeature({ year: 2026, month: 6 });

        // Assert
        const total = byFeature.reduce((sum, r) => sum + r.calls, 0);
        expect(total).toBe(9);
        expect(daily.reduce((sum, r) => sum + r.calls, 0)).toBe(total);
        expect(daily).toHaveLength(30);
        expect(daily[0]?.day).toBe('2026-06-01');
        expect(daily[0]?.calls).toBe(2);
        expect(daily[29]?.day).toBe('2026-06-30');
        expect(daily[29]?.calls).toBe(4);
    });

    it('buckets the monthly report by Argentina month', async () => {
        // Arrange
        await seedAt('2026-07-01T02:30:00.000Z', 2); // 30 June in Argentina
        await seedAt('2026-07-01T03:30:00.000Z', 3); // 1 July in Argentina

        // Act
        const monthly = await getMonthlyUsage({
            since: new Date('2026-06-01T03:00:00.000Z'),
            until: new Date('2026-08-01T03:00:00.000Z')
        });

        // Assert
        expect(monthly.map((r) => [r.month, r.calls])).toEqual([
            ['2026-06', 2],
            ['2026-07', 3]
        ]);
    });
});
