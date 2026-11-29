/**
 * Unit tests for the AI quota balance schemas (HOS-2674).
 */
import { AI_QUOTA_UNLIMITED_LIMIT_VALUE, MARKET_TIMEZONE } from '@repo/utils';
import { describe, expect, it } from 'vitest';
import { LimitKeyEnum } from '../../../src/catalog/key-enums.js';
import { UNLIMITED_LIMIT_VALUE } from '../../../src/catalog/unlimited-limit.js';
import {
    AiOwnerChatUsageSchema,
    AiQuotaBalanceSchema,
    AiUsagePeriodSchema,
    AiUsageQuerySchema,
    AiUsageResponseSchema
} from '../../../src/entities/ai/ai-usage-balance.schema.js';

const PERIOD = {
    startsAt: '2026-11-01T03:00:00.000Z',
    resetsAt: '2026-12-01T03:00:00.000Z',
    timeZone: 'America/Argentina/Buenos_Aires'
} as const;

describe('AiQuotaBalanceSchema', () => {
    it('accepts a metered balance', () => {
        expect(
            AiQuotaBalanceSchema.safeParse({ kind: 'metered', used: 3, limit: 10, remaining: 7 })
                .success
        ).toBe(true);
    });

    it('accepts an unlimited balance and rejects a limit on it', () => {
        const parsed = AiQuotaBalanceSchema.parse({ kind: 'unlimited', used: 41, limit: 99 });
        expect(parsed).toEqual({ kind: 'unlimited', used: 41 });
    });

    it('rejects a metered balance without remaining', () => {
        expect(AiQuotaBalanceSchema.safeParse({ kind: 'metered', used: 1, limit: 2 }).success).toBe(
            false
        );
    });

    it.each([
        { kind: 'metered', used: -1, limit: 10, remaining: 0 },
        { kind: 'metered', used: 1.5, limit: 10, remaining: 0 },
        { kind: 'metered', used: 1, limit: 10, remaining: -1 },
        { kind: 'other', used: 1 }
    ])('rejects %o', (value) => {
        expect(AiQuotaBalanceSchema.safeParse(value).success).toBe(false);
    });
});

describe('AiUsageQuerySchema', () => {
    it.each(['tourist', 'owner'])('accepts scope=%s', (scope) => {
        expect(AiUsageQuerySchema.safeParse({ scope }).success).toBe(true);
    });

    it.each([{}, { scope: 'admin' }, { scope: '' }])('rejects %o', (value) => {
        expect(AiUsageQuerySchema.safeParse(value).success).toBe(false);
    });
});

describe('AiUsagePeriodSchema', () => {
    it('pins the time zone literal to the market time zone', () => {
        expect(PERIOD.timeZone).toBe(MARKET_TIMEZONE);
        expect(AiUsagePeriodSchema.safeParse(PERIOD).success).toBe(true);
        expect(AiUsagePeriodSchema.safeParse({ ...PERIOD, timeZone: 'UTC' }).success).toBe(false);
    });
});

describe('unlimited sentinel parity', () => {
    it('@repo/utils mirrors the catalog UNLIMITED_LIMIT_VALUE', () => {
        expect(AI_QUOTA_UNLIMITED_LIMIT_VALUE).toBe(UNLIMITED_LIMIT_VALUE);
    });
});

describe('AiOwnerChatUsageSchema', () => {
    it('uses the LimitKeyEnum values for the limit key', () => {
        for (const limitKey of [
            LimitKeyEnum.MAX_AI_CHAT_PER_MONTH,
            LimitKeyEnum.MAX_AI_CHAT_VENUE_PER_MONTH,
            LimitKeyEnum.MAX_AI_CHAT_EXPERIENCE_PER_MONTH
        ]) {
            expect(
                AiOwnerChatUsageSchema.safeParse({
                    vertical: 'venue',
                    limitKey,
                    balance: { kind: 'unlimited', used: 0 }
                }).success
            ).toBe(true);
        }
        expect(
            AiOwnerChatUsageSchema.safeParse({
                vertical: 'venue',
                limitKey: LimitKeyEnum.MAX_AI_SEARCH_PER_MONTH,
                balance: { kind: 'unlimited', used: 0 }
            }).success
        ).toBe(false);
    });
});

describe('AiUsageResponseSchema', () => {
    it('accepts the tourist example of the spec', () => {
        const result = AiUsageResponseSchema.safeParse({
            period: PERIOD,
            tourist: {
                chat: { kind: 'metered', used: 3, limit: 10, remaining: 7 },
                search: { kind: 'unlimited', used: 41 }
            }
        });
        expect(result.success).toBe(true);
    });

    it('accepts an owner response with no entitled vertical', () => {
        expect(AiUsageResponseSchema.safeParse({ period: PERIOD, owner: [] }).success).toBe(true);
    });

    it('rejects a response without period', () => {
        expect(AiUsageResponseSchema.safeParse({ owner: [] }).success).toBe(false);
    });
});
