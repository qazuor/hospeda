/**
 * HOS-2674 R-7 against a real database: the ai-usage endpoint service and the
 * chat quota gate read the same count and the same limit, so the counter says
 * `remaining 0` exactly when the gate refuses.
 */

import { getMonthlyCallCount } from '@repo/ai-core';
import { aiUsage, getDb } from '@repo/db';
import { VerticalEnum } from '@repo/schemas';
import { rehydrateEffectiveSet } from '@repo/verticals';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { readAiQuotaBalances } from '../../../src/services/ai-quota-balance';
import { validateApiEnv } from '../../../src/utils/env';
import { TOURIST_CHAT_QUOTA_FEATURES } from '../../../src/utils/listing-access/ai-quota-catalog';
import { evaluateAiQuota } from '../../../src/utils/listing-access/ai-quota-gate';
import { testDb } from '../../e2e/setup/test-database';
import { createMockActorUser } from '../helpers/mock-actor';

const LIMIT = 10;

const touristSet = (userId: string) =>
    rehydrateEffectiveSet({
        version: 1,
        userId,
        vertical: VerticalEnum.TOURIST,
        hasLiveNonTrialTitle: false,
        inheritsTouristVip: false,
        entries: [{ key: 'max_ai_chat_consumer_per_month', value: LIMIT, strategy: 'MAX' as const }]
    });

describe('HOS-2674 — endpoint/gate parity (real DB)', () => {
    let ownerId: string;
    let touristId: string;

    beforeAll(async () => {
        await testDb.setup();
        await testDb.clean();
        validateApiEnv();
    });

    beforeEach(async () => {
        ownerId = (await createMockActorUser({ label: 'owner' })).id;
        touristId = (await createMockActorUser({ label: 'tourist' })).id;
    });

    afterEach(async () => {
        await testDb.clean();
    });

    afterAll(async () => {
        await testDb.teardown();
    });

    const seed = async (feature: string, status = 'success') => {
        await getDb().insert(aiUsage).values({
            userId: ownerId,
            consumerUserId: touristId,
            feature,
            provider: 'stub',
            model: 'stub-model',
            tokensIn: 1,
            tokensOut: 1,
            costEstimateMicroUsd: 1,
            latencyMs: 1,
            status
        });
    };

    const endpointRemaining = async () => {
        const result = await readAiQuotaBalances({
            userId: touristId,
            scope: 'tourist',
            now: new Date(),
            ports: {
                effectiveSet: async () => touristSet(touristId),
                count: getMonthlyCallCount
            }
        });
        const chat = result.tourist?.chat;
        return chat?.kind === 'metered' ? chat : undefined;
    };

    const gate = () =>
        evaluateAiQuota({
            userId: touristId,
            vertical: VerticalEnum.TOURIST,
            feature: 'chat_venue',
            limitKey: 'max_ai_chat_consumer_per_month',
            countKeyedBy: 'consumer',
            countFeatures: TOURIST_CHAT_QUOTA_FEATURES,
            effectiveSetSnapshot: touristSet(touristId)
        });

    it('reports remaining 1 and allows at 9 counted rows, then remaining 0 and refuses at 10', async () => {
        // Arrange: 9 counted rows across the 3 chat features, plus uncounted noise.
        for (let i = 0; i < 4; i++) await seed('chat');
        for (let i = 0; i < 3; i++) await seed('chat_venue');
        for (let i = 0; i < 2; i++) await seed('chat_experience');
        await seed('chat', 'quota_exceeded');
        await seed('chat', 'error');

        // Act + Assert: 9 of 10
        expect(await endpointRemaining()).toMatchObject({ used: 9, limit: LIMIT, remaining: 1 });
        expect(await gate()).toEqual({ allowed: true });

        // Act + Assert: the 10th counted row
        await seed('chat_experience');
        expect(await endpointRemaining()).toMatchObject({ used: 10, remaining: 0 });
        expect(await gate()).toMatchObject({
            allowed: false,
            reason: 'quota',
            key: 'max_ai_chat_consumer_per_month',
            max: LIMIT,
            count: 10
        });
    });

    it('AC-2.4: over the unified limit the balance clamps to 0 and the gate refuses', async () => {
        // Arrange: 10 chat + 10 chat_venue as in the transition month.
        for (let i = 0; i < 10; i++) await seed('chat');
        for (let i = 0; i < 10; i++) await seed('chat_venue');

        // Act + Assert
        expect(await endpointRemaining()).toMatchObject({ used: 20, limit: LIMIT, remaining: 0 });
        expect(await gate()).toMatchObject({ allowed: false, count: 20 });
    });
});
