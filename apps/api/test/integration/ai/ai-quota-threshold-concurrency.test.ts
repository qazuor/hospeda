/**
 * HOS-2674 AC-6.2 against a real database: finalizers that cross the same
 * threshold at the same time produce exactly ONE `email_outbox` row, because the
 * unique `email_outbox_dedup_key_uidx` absorbs the second insert.
 *
 * Two shapes, both real-DB: the enqueue service called twice through
 * `Promise.all` (deterministic statuses), and two real `finalizeChatTurn` calls
 * (real `recordAiUsage`, detached threshold check).
 */

import { aiUsage, emailOutbox, eq, getDb, users } from '@repo/db';
import type { StreamTextFinalMeta } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/services/ai-chat-persistence.js', () => ({
    persistChatTurn: vi.fn().mockResolvedValue({
        conversationId: 'conv-1',
        userMessageId: 'user-1',
        assistantMessageId: 'assistant-1'
    })
}));
vi.mock('../../../src/services/ai-chat-answer-classifier.js', () => ({
    scheduleChatAnswerClassification: vi.fn()
}));
vi.mock('../../../src/routes/ai/protected/chat.helpers.js', () => ({
    captureChatEvent: vi.fn()
}));
vi.mock('../../../src/utils/ai-rate-overrides.js', () => ({
    loadModelRateOverrides: vi.fn().mockResolvedValue({})
}));

import { finalizeChatTurn } from '../../../src/routes/ai/protected/chat.finalize';
import { enqueueOwnerAiQuotaThresholdNotice } from '../../../src/services/ai-quota-threshold/ai-quota-threshold-notice';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import { createMockActorUser } from '../helpers/mock-actor';

const LIMIT = 50;
const THRESHOLD_TEMPLATE = 'ai_chat_quota_threshold';

const META: StreamTextFinalMeta = {
    usage: { promptTokens: 10, completionTokens: 20, totalTokens: 30 },
    provider: 'openai',
    model: 'gpt-4o-mini',
    finishReason: 'stop'
};

describe('HOS-2674 AC-6.2: parallel finalizers produce one outbox row (real DB)', () => {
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

    const seedCounted = async (count: number) => {
        const values = Array.from({ length: count }, () => ({
            userId: ownerId,
            consumerUserId: touristId,
            feature: 'chat',
            provider: 'stub',
            model: 'stub-model',
            tokensIn: 1,
            tokensOut: 1,
            costEstimateMicroUsd: 1,
            latencyMs: 1,
            status: 'success'
        }));
        await getDb().insert(aiUsage).values(values);
    };

    const outboxRows = () =>
        getDb().select().from(emailOutbox).where(eq(emailOutbox.template, THRESHOLD_TEMPLATE));

    it('two enqueue calls through Promise.all leave exactly one row (ENQUEUED + DUPLICATE)', async () => {
        // Arrange: 40 of 50 counted rows is the 80% threshold
        await seedCounted(40);
        const input = {
            ownerId,
            vertical: 'accommodation' as const,
            feature: 'chat' as const,
            limit: LIMIT,
            now: new Date()
        };

        // Act
        const results = await Promise.all([
            enqueueOwnerAiQuotaThresholdNotice(input),
            enqueueOwnerAiQuotaThresholdNotice(input)
        ]);

        // Assert
        expect(results.map((result) => result.status).sort()).toEqual(['DUPLICATE', 'ENQUEUED']);
        const rows = await outboxRows();
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
            recipientUserId: ownerId,
            template: THRESHOLD_TEMPLATE,
            payload: expect.objectContaining({
                vertical: 'accommodation',
                threshold: 80,
                limit: LIMIT
            })
        });
    });

    it('two real finalizeChatTurn calls crossing 80% at once leave exactly one row', async () => {
        // Arrange: 39 counted rows; each finalizer records one more (40, 41), so
        // both detached checks read a count at or above 40.
        await seedCounted(39);
        const finalizeInput = {
            resolvedMeta: META,
            assistantText: 'Sí, hay estacionamiento.',
            feature: 'chat' as const,
            entityType: 'accommodation' as const,
            entityId: '11111111-1111-4111-8111-111111111111',
            ownerId,
            actorId: touristId,
            ownerChatLimit: LIMIT,
            locale: 'es' as never,
            conversationId: null,
            userMessage: '¿Hay estacionamiento?',
            handlerStartMs: Date.now()
        };

        // Act
        await Promise.all([finalizeChatTurn(finalizeInput), finalizeChatTurn(finalizeInput)]);
        // The threshold check is detached: wait for it, then for any late second insert.
        await vi.waitFor(
            async () => expect((await outboxRows()).length).toBeGreaterThanOrEqual(1),
            {
                timeout: 5000
            }
        );
        await new Promise((resolve) => setTimeout(resolve, 500));

        // Assert
        const rows = await outboxRows();
        expect(rows).toHaveLength(1);
        expect(rows[0]?.payload).toMatchObject({ threshold: 80, limit: LIMIT });
    });
    it('I-3: a limit lowered below usage yields ONE 100% row the gate refusal can re-trigger', async () => {
        // Arrange: 60 counted calls, the owner's limit was lowered to 50 mid-month,
        // so the owner gate refuses every turn and the finalizer never runs.
        await seedCounted(60);
        const input = {
            ownerId,
            vertical: 'accommodation' as const,
            feature: 'chat' as const,
            limit: LIMIT,
            now: new Date()
        };

        // Act: the chat route's refusal path calls the notice on every refused turn.
        const first = await enqueueOwnerAiQuotaThresholdNotice(input);
        const second = await enqueueOwnerAiQuotaThresholdNotice(input);

        // Assert
        expect(first.status).toBe('ENQUEUED');
        expect(second.status).toBe('DUPLICATE');
        const rows = await outboxRows();
        expect(rows).toHaveLength(1);
        expect(rows[0]?.payload).toMatchObject({ threshold: 100, used: 60, limit: LIMIT });
    });

    it('I-4: a soft-deleted owner gets no email, an active owner still does', async () => {
        // Arrange
        await seedCounted(50);
        const input = {
            ownerId,
            vertical: 'accommodation' as const,
            feature: 'chat' as const,
            limit: LIMIT,
            now: new Date()
        };
        await getDb().update(users).set({ deletedAt: new Date() }).where(eq(users.id, ownerId));

        // Act
        const deleted = await enqueueOwnerAiQuotaThresholdNotice(input);

        // Assert
        expect(deleted.status).toBe('NO_RECIPIENT');
        expect(await outboxRows()).toHaveLength(0);

        // Act: restore the owner
        await getDb().update(users).set({ deletedAt: null }).where(eq(users.id, ownerId));
        const active = await enqueueOwnerAiQuotaThresholdNotice(input);

        // Assert
        expect(active.status).toBe('ENQUEUED');
        expect(await outboxRows()).toHaveLength(1);
    });
});
