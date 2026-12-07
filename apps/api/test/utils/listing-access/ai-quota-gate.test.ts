import { getMonthlyCallCount, recordAiUsage } from '@repo/ai-core';
import { VerticalEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
    effectiveSet: vi.fn(),
    count: 0
}));

vi.mock('../../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({ effectiveSet: state.effectiveSet })
}));
vi.mock('@repo/ai-core', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/ai-core')>()),
    getMonthlyCallCount: vi.fn(async () => state.count),
    recordAiUsage: vi.fn(async () => undefined)
}));

import { getLimitKeyCountingWindow } from '@repo/schemas';
import {
    AI_LIMIT_KEY_BY_FEATURE,
    enforceAiQuota,
    evaluateAiQuota,
    UnsupportedCountingWindowError
} from '../../../src/utils/listing-access/ai-quota-gate';

function makeEffectiveSet(args: { entitlement: number; limit?: number }) {
    return {
        entitlements: { get: () => args.entitlement },
        limits: { get: () => args.limit }
    } as never;
}

describe('AI quota gate', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        state.count = 0;
        state.effectiveSet.mockImplementation(async () =>
            makeEffectiveSet({ entitlement: 1, limit: 5 })
        );
    });

    it('denies missing entitlement without counting usage', async () => {
        state.effectiveSet.mockImplementation(async () =>
            makeEffectiveSet({ entitlement: 0, limit: 5 })
        );
        await expect(
            evaluateAiQuota({
                userId: 'owner',
                vertical: VerticalEnum.ACCOMMODATION,
                feature: 'text_improve',
                entitlementKey: 'ai_text_improve',
                limitKey: 'max_ai_text_improve_per_month'
            })
        ).resolves.toEqual({
            allowed: false,
            reason: 'entitlement',
            key: 'ai_text_improve',
            max: 0,
            count: 0
        });
        expect(getMonthlyCallCount).not.toHaveBeenCalled();
    });

    it('uses the next call count and allows a call up to the effective limit', async () => {
        state.count = 4;
        await expect(
            evaluateAiQuota({
                userId: 'owner',
                vertical: VerticalEnum.ACCOMMODATION,
                feature: 'text_improve',
                entitlementKey: 'ai_text_improve',
                limitKey: 'max_ai_text_improve_per_month'
            })
        ).resolves.toEqual({ allowed: true });
    });

    it('counts by user_id by default and forwards countKeyedBy=consumer (HOS-2095)', async () => {
        const base = {
            userId: 'tourist',
            vertical: VerticalEnum.TOURIST,
            feature: 'chat',
            limitKey: 'max_ai_chat_consumer_per_month'
        } as const;

        await evaluateAiQuota(base);
        expect(vi.mocked(getMonthlyCallCount).mock.calls[0]?.[0]).not.toHaveProperty('keyedBy');

        await evaluateAiQuota({ ...base, countKeyedBy: 'consumer' });
        expect(vi.mocked(getMonthlyCallCount).mock.calls[1]?.[0]).toMatchObject({
            userId: 'tourist',
            features: ['chat'],
            keyedBy: 'consumer'
        });
    });

    it('counts [feature] by default and sums countFeatures when given (HOS-2674 D-1)', async () => {
        const base = {
            userId: 'tourist',
            vertical: VerticalEnum.TOURIST,
            feature: 'chat_venue',
            limitKey: 'max_ai_chat_consumer_per_month',
            countKeyedBy: 'consumer'
        } as const;

        await evaluateAiQuota(base);
        expect(vi.mocked(getMonthlyCallCount).mock.calls[0]?.[0]).toMatchObject({
            features: ['chat_venue']
        });

        await evaluateAiQuota({
            ...base,
            countFeatures: ['chat', 'chat_venue', 'chat_experience']
        });
        expect(vi.mocked(getMonthlyCallCount).mock.calls[1]?.[0]).toMatchObject({
            features: ['chat', 'chat_venue', 'chat_experience']
        });
    });

    it('AC-2.1: refuses with the unified count while recording the vertical feature', async () => {
        // Arrange: 4 + 3 + 2 rows summed by the count; limit 10 -> 9 allowed, 10 refused.
        state.effectiveSet.mockImplementation(async () =>
            makeEffectiveSet({ entitlement: 1, limit: 10 })
        );
        const args = {
            userId: 'tourist',
            vertical: VerticalEnum.TOURIST,
            feature: 'chat_experience',
            limitKey: 'max_ai_chat_consumer_per_month',
            countKeyedBy: 'consumer',
            countFeatures: ['chat', 'chat_venue', 'chat_experience']
        } as const;
        state.count = 9;
        await expect(enforceAiQuota(args)).resolves.toBeUndefined();

        // Act + Assert
        state.count = 10;
        await expect(enforceAiQuota(args)).rejects.toMatchObject({
            code: 'LIMIT_REACHED',
            details: {
                limitKey: 'max_ai_chat_consumer_per_month',
                currentCount: 10,
                maxAllowed: 10
            }
        });
        expect(vi.mocked(recordAiUsage).mock.calls[0]?.[0]).toMatchObject({
            feature: 'chat_experience',
            status: 'quota_exceeded'
        });
    });

    it('records quota_exceeded before throwing at the effective limit', async () => {
        state.count = 5;
        state.effectiveSet.mockImplementation(async () =>
            makeEffectiveSet({ entitlement: 1, limit: 5 })
        );
        await expect(
            enforceAiQuota({
                userId: 'owner',
                vertical: VerticalEnum.ACCOMMODATION,
                feature: 'text_improve',
                entitlementKey: 'ai_text_improve',
                limitKey: 'max_ai_text_improve_per_month'
            })
        ).rejects.toMatchObject({
            code: 'LIMIT_REACHED',
            details: { currentCount: 5, maxAllowed: 5 }
        });
        expect(recordAiUsage).toHaveBeenCalledWith(
            expect.objectContaining({ status: 'quota_exceeded' })
        );
    });

    it('HOS-2100: without an attribution the quota_exceeded row is keyed to userId only', async () => {
        // Arrange
        state.count = 5;

        // Act
        await expect(
            enforceAiQuota({
                userId: 'owner',
                vertical: VerticalEnum.ACCOMMODATION,
                feature: 'text_improve',
                entitlementKey: 'ai_text_improve',
                limitKey: 'max_ai_text_improve_per_month'
            })
        ).rejects.toMatchObject({ code: 'LIMIT_REACHED' });

        // Assert: exact shape, so a stray consumer would turn this red.
        expect(vi.mocked(recordAiUsage).mock.calls[0]?.[0]).toEqual({
            userId: 'owner',
            feature: 'text_improve',
            provider: 'none',
            model: 'none',
            promptTokens: 0,
            completionTokens: 0,
            latencyMs: 0,
            status: 'quota_exceeded'
        });
    });

    it('HOS-2100: a consumer-side chat rejection is recorded owner-keyed with the visitor as consumer', async () => {
        // Arrange: the visitor's own quota is exhausted.
        state.count = 5;

        // Act
        await expect(
            enforceAiQuota({
                userId: 'tourist',
                vertical: VerticalEnum.TOURIST,
                feature: 'chat',
                limitKey: 'max_ai_chat_consumer_per_month',
                countKeyedBy: 'consumer',
                usageAttribution: { userId: 'owner', consumerUserId: 'tourist' }
            })
        ).rejects.toMatchObject({ code: 'LIMIT_REACHED' });

        // Assert: the count still ran keyed by the visitor...
        expect(vi.mocked(getMonthlyCallCount).mock.calls[0]?.[0]).toMatchObject({
            userId: 'tourist',
            keyedBy: 'consumer'
        });
        // ...but the rejected-attempt row has the HOS-2095 owner/visitor shape.
        expect(vi.mocked(recordAiUsage).mock.calls[0]?.[0]).toEqual({
            userId: 'owner',
            consumerUserId: 'tourist',
            feature: 'chat',
            provider: 'none',
            model: 'none',
            promptTokens: 0,
            completionTokens: 0,
            latencyMs: 0,
            status: 'quota_exceeded'
        });
    });

    it('treats an absent limit as zero', async () => {
        state.effectiveSet.mockImplementation(async () => makeEffectiveSet({ entitlement: 1 }));
        await expect(
            evaluateAiQuota({
                userId: 'owner',
                vertical: VerticalEnum.ACCOMMODATION,
                feature: 'text_improve',
                entitlementKey: 'ai_text_improve',
                limitKey: 'max_ai_text_improve_per_month'
            })
        ).resolves.toMatchObject({ allowed: false, reason: 'quota', max: 0, count: 0 });
    });
});

describe('HOS-2783 — the AI quota gate only counts calendar_month keys', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        state.effectiveSet.mockImplementation(async () =>
            makeEffectiveSet({ entitlement: 1, limit: 50 })
        );
    });

    it('AC-8: throws UnsupportedCountingWindowError for a trial_period key, before counting', async () => {
        await expect(
            evaluateAiQuota({
                userId: 'owner',
                vertical: VerticalEnum.ACCOMMODATION,
                feature: 'whatsapp_assistant',
                limitKey: 'max_whatsapp_interactions_per_trial'
            })
        ).rejects.toBeInstanceOf(UnsupportedCountingWindowError);
        expect(getMonthlyCallCount).not.toHaveBeenCalled();
    });

    it('every key of AI_LIMIT_KEY_BY_FEATURE counts over calendar_month', () => {
        const keys = Object.values(AI_LIMIT_KEY_BY_FEATURE);
        expect(keys.length).toBeGreaterThan(0);
        for (const key of keys) {
            expect(getLimitKeyCountingWindow({ key })).toBe('calendar_month');
        }
    });
});
