/**
 * @file hos-2095-ai-usage-consumer-count.integration.test.ts
 * @description HOS-2095: a listing-chat request writes ONE `ai_usage` row —
 * the owner bears it (`user_id`) and the tourist who asked rides on it
 * (`consumer_user_id`). This suite proves, against the real table, that the
 * quota count reads the right column for each side:
 *
 * 1. `keyedBy: 'user'` (default) counts the rows a user is billed for.
 * 2. `keyedBy: 'consumer'` counts the rows a user consumed on someone else's
 *    listing, and never the rows billed to that user as an owner.
 * 3. A self-chat (owner === consumer) is ONE row that advances each side once.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { countAiUsageForUserFeatureMonth } from '../../../ai-core/src/storage/usage.queries.ts';
import { insertAiUsage } from '../../../ai-core/src/storage/usage.storage.ts';
import { getQuotaMonthRange } from '../../../ai-core/src/usage/reporting/month-range.ts';
import { users } from '../../src/schemas/user/user.dbschema.ts';
import { closeTestPool, testData, withTestTransaction } from './helpers.ts';

const DB_AVAILABLE = Boolean(process.env.HOSPEDA_TEST_DATABASE_URL);

// Rows take `created_at = now()`, so the window is the current Argentina month
// (HOS-2674 D-2), the same one the quota gate counts.
const { monthStart: MONTH_START, monthEnd: MONTH_END } = getQuotaMonthRange({ now: new Date() });
const QUOTA_STATUSES = ['success', 'fallback'] as const;

describe.skipIf(!DB_AVAILABLE)('HOS-2095 · ai_usage consumer-keyed quota count', () => {
    afterAll(async () => {
        await closeTestPool();
    });

    it('counts the owner by user_id and the tourist by consumer_user_id', async () => {
        await withTestTransaction(async (tx) => {
            // Arrange — an owner who is ALSO a tourist on another listing.
            const owner = testData.user({ displayName: 'Owner' });
            const tourist = testData.user({ displayName: 'Tourist' });
            await tx.insert(users).values([owner, tourist]);

            const row = (userId: string, consumerUserId: string, status = 'success') =>
                insertAiUsage({
                    userId,
                    consumerUserId,
                    feature: 'chat',
                    provider: 'stub',
                    model: 'stub-model',
                    tokensIn: 10,
                    tokensOut: 5,
                    costEstimateMicroUsd: 100,
                    latencyMs: 1,
                    status,
                    tx
                });

            // Two tourist questions on the owner's listing, one error (not counted).
            await row(owner.id, tourist.id);
            await row(owner.id, tourist.id);
            await row(owner.id, tourist.id, 'error');
            // The owner asks once on the tourist's listing (roles reversed).
            await row(tourist.id, owner.id);

            const count = (userId: string, keyedBy?: 'user' | 'consumer') =>
                countAiUsageForUserFeatureMonth({
                    userId,
                    features: ['chat'],
                    monthStart: MONTH_START,
                    monthEnd: MONTH_END,
                    statuses: QUOTA_STATUSES,
                    ...(keyedBy ? { keyedBy } : {}),
                    tx
                });

            // Act + Assert — owner side (billed rows).
            expect(await count(owner.id)).toBe(2);
            expect(await count(owner.id, 'user')).toBe(2);
            // Consumer side: the questions each user ASKED, never their billed rows.
            expect(await count(tourist.id, 'consumer')).toBe(2);
            expect(await count(owner.id, 'consumer')).toBe(1);
            expect(await count(tourist.id, 'user')).toBe(1);
        });
    });

    it('cutover month: legacy consumer-keyed rows (consumer_user_id NULL) still count', async () => {
        await withTestTransaction(async (tx) => {
            // Arrange — a tourist who already chatted BEFORE the fix shipped
            // (legacy pair: owner row + consumer row keyed by user_id, both
            // with consumer_user_id NULL), then once AFTER it (one row).
            const owner = testData.user({ displayName: 'Owner' });
            const tourist = testData.user({ displayName: 'Tourist' });
            await tx.insert(users).values([owner, tourist]);

            const insert = (userId: string, consumerUserId?: string, status = 'success') =>
                insertAiUsage({
                    userId,
                    ...(consumerUserId ? { consumerUserId } : {}),
                    feature: 'chat',
                    provider: 'stub',
                    model: 'stub-model',
                    tokensIn: 10,
                    tokensOut: 5,
                    costEstimateMicroUsd: 100,
                    latencyMs: 1,
                    status,
                    tx
                });

            // Legacy (pre-HOS-2095) pairs: two questions.
            await insert(owner.id);
            await insert(tourist.id);
            await insert(owner.id);
            await insert(tourist.id);
            // Legacy quota_exceeded row: never counted.
            await insert(tourist.id, undefined, 'quota_exceeded');
            // Post-fix: one question, one row.
            await insert(owner.id, tourist.id);

            const count = (userId: string, keyedBy?: 'user' | 'consumer') =>
                countAiUsageForUserFeatureMonth({
                    userId,
                    features: ['chat'],
                    monthStart: MONTH_START,
                    monthEnd: MONTH_END,
                    statuses: QUOTA_STATUSES,
                    ...(keyedBy ? { keyedBy } : {}),
                    tx
                });

            // Assert — the tourist keeps the 2 legacy questions + 1 new = 3
            // (not reset to 1: the cutover must not fail open).
            expect(await count(tourist.id, 'consumer')).toBe(3);
            // Owner side is unchanged by the cutover: 2 legacy + 1 new.
            expect(await count(owner.id)).toBe(3);
        });
    });

    it('a self-chat is one row that advances each side exactly once', async () => {
        await withTestTransaction(async (tx) => {
            const owner = testData.user({ displayName: 'Self chatter' });
            await tx.insert(users).values(owner);

            const inserted = await insertAiUsage({
                userId: owner.id,
                consumerUserId: owner.id,
                feature: 'chat',
                provider: 'stub',
                model: 'stub-model',
                tokensIn: 10,
                tokensOut: 5,
                costEstimateMicroUsd: 100,
                latencyMs: 1,
                status: 'success',
                tx
            });
            expect(inserted.consumerUserId).toBe(owner.id);

            const base = {
                userId: owner.id,
                features: ['chat'],
                monthStart: MONTH_START,
                monthEnd: MONTH_END,
                statuses: QUOTA_STATUSES,
                tx
            } as const;
            expect(await countAiUsageForUserFeatureMonth(base)).toBe(1);
            expect(await countAiUsageForUserFeatureMonth({ ...base, keyedBy: 'consumer' })).toBe(1);
        });
    });

    it('stores consumer_user_id as NULL when the caller omits it', async () => {
        await withTestTransaction(async (tx) => {
            const user = testData.user({ displayName: 'Text improver' });
            await tx.insert(users).values(user);

            const inserted = await insertAiUsage({
                userId: user.id,
                feature: 'text_improve',
                provider: 'stub',
                model: 'stub-model',
                tokensIn: 1,
                tokensOut: 1,
                costEstimateMicroUsd: 0,
                latencyMs: 1,
                status: 'success',
                tx
            });
            expect(inserted.consumerUserId).toBeNull();
        });
    });
});
