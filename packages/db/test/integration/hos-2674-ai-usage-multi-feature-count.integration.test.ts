/**
 * @file hos-2674-ai-usage-multi-feature-count.integration.test.ts
 * @description HOS-2674 D-1: the tourist's chat balance is ONE count across
 * `chat`, `chat_venue` and `chat_experience`. Proves against the real table that
 * `countAiUsageForUserFeatureMonth({ features })` sums `feature IN (...)`, keeps
 * the status filter and the consumer / legacy-null rules, and never counts rows
 * billed to the user as an owner (AC-2.1, AC-2.2, AC-2.3).
 */
import { afterAll, describe, expect, it } from 'vitest';
import { countAiUsageForUserFeatureMonth } from '../../../ai-core/src/storage/usage.queries.ts';
import { insertAiUsage } from '../../../ai-core/src/storage/usage.storage.ts';
import { getQuotaMonthRange } from '../../../ai-core/src/usage/reporting/month-range.ts';
import { users } from '../../src/schemas/user/user.dbschema.ts';
import { closeTestPool, testData, withTestTransaction } from './helpers.ts';

const DB_AVAILABLE = Boolean(process.env.HOSPEDA_TEST_DATABASE_URL);

const { monthStart: MONTH_START, monthEnd: MONTH_END } = getQuotaMonthRange({ now: new Date() });
const QUOTA_STATUSES = ['success', 'fallback'] as const;
const CHAT_FEATURES = ['chat', 'chat_venue', 'chat_experience'] as const;

describe.skipIf(!DB_AVAILABLE)('HOS-2674 · ai_usage multi-feature quota count', () => {
    afterAll(async () => {
        await closeTestPool();
    });

    it('sums feature IN (...) across the three chat features for the consumer (AC-2.1)', async () => {
        await withTestTransaction(async (tx) => {
            // Arrange: 4 chat + 3 chat_venue + 2 chat_experience as consumer, plus noise.
            const owner = testData.user({ displayName: 'Owner' });
            const tourist = testData.user({ displayName: 'Tourist' });
            await tx.insert(users).values([owner, tourist]);

            const row = (
                feature: string,
                userId: string,
                consumerUserId?: string,
                status = 'success'
            ) =>
                insertAiUsage({
                    userId,
                    ...(consumerUserId ? { consumerUserId } : {}),
                    feature,
                    provider: 'stub',
                    model: 'stub-model',
                    tokensIn: 1,
                    tokensOut: 1,
                    costEstimateMicroUsd: 1,
                    latencyMs: 1,
                    status,
                    tx
                });

            for (let i = 0; i < 4; i++) await row('chat', owner.id, tourist.id);
            for (let i = 0; i < 3; i++) await row('chat_venue', owner.id, tourist.id);
            for (let i = 0; i < 2; i++) await row('chat_experience', owner.id, tourist.id);
            // Not counted: failed status, a different feature, another consumer.
            await row('chat', owner.id, tourist.id, 'error');
            await row('chat', owner.id, tourist.id, 'quota_exceeded');
            await row('search', tourist.id);
            await row('chat', tourist.id, owner.id);

            const base = {
                monthStart: MONTH_START,
                monthEnd: MONTH_END,
                statuses: QUOTA_STATUSES,
                tx
            } as const;

            // Act + Assert
            expect(
                await countAiUsageForUserFeatureMonth({
                    ...base,
                    userId: tourist.id,
                    features: CHAT_FEATURES,
                    keyedBy: 'consumer'
                })
            ).toBe(9);
            // A single feature still counts only its own rows.
            expect(
                await countAiUsageForUserFeatureMonth({
                    ...base,
                    userId: tourist.id,
                    features: ['chat'],
                    keyedBy: 'consumer'
                })
            ).toBe(4);
        });
    });

    it('does not count rows billed to the tourist as an owner when keyed by consumer (AC-2.2)', async () => {
        await withTestTransaction(async (tx) => {
            // Arrange: the tourist is only `user_id` (billed as an owner) on 2 venue rows,
            // and a legacy row (consumer NULL, user_id = tourist) which DOES count.
            const owner = testData.user({ displayName: 'Owner' });
            const tourist = testData.user({ displayName: 'Tourist' });
            await tx.insert(users).values([owner, tourist]);

            const row = (feature: string, userId: string, consumerUserId?: string) =>
                insertAiUsage({
                    userId,
                    ...(consumerUserId ? { consumerUserId } : {}),
                    feature,
                    provider: 'stub',
                    model: 'stub-model',
                    tokensIn: 1,
                    tokensOut: 1,
                    costEstimateMicroUsd: 1,
                    latencyMs: 1,
                    status: 'success',
                    tx
                });

            await row('chat_venue', tourist.id, owner.id);
            await row('chat_venue', tourist.id, owner.id);
            await row('chat_experience', tourist.id); // legacy: consumer_user_id IS NULL

            // Act
            const consumed = await countAiUsageForUserFeatureMonth({
                userId: tourist.id,
                features: CHAT_FEATURES,
                monthStart: MONTH_START,
                monthEnd: MONTH_END,
                statuses: QUOTA_STATUSES,
                keyedBy: 'consumer',
                tx
            });

            // Assert: only the legacy row counts for the consumer side.
            expect(consumed).toBe(1);
        });
    });

    it('keeps the owner gate per vertical: only that vertical feature counts (AC-2.3)', async () => {
        await withTestTransaction(async (tx) => {
            // Arrange
            const owner = testData.user({ displayName: 'Owner' });
            const tourist = testData.user({ displayName: 'Tourist' });
            await tx.insert(users).values([owner, tourist]);

            const row = (feature: string) =>
                insertAiUsage({
                    userId: owner.id,
                    consumerUserId: tourist.id,
                    feature,
                    provider: 'stub',
                    model: 'stub-model',
                    tokensIn: 1,
                    tokensOut: 1,
                    costEstimateMicroUsd: 1,
                    latencyMs: 1,
                    status: 'success',
                    tx
                });

            await row('chat_venue');
            await row('chat_venue');
            await row('chat');

            // Act
            const venueCount = await countAiUsageForUserFeatureMonth({
                userId: owner.id,
                features: ['chat_venue'],
                monthStart: MONTH_START,
                monthEnd: MONTH_END,
                statuses: QUOTA_STATUSES,
                tx
            });

            // Assert
            expect(venueCount).toBe(2);
        });
    });
});
