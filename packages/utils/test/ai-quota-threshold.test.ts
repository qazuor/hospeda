import { describe, expect, it } from 'vitest';
import {
    AI_QUOTA_NEAR_LIMIT_RATIO,
    AI_QUOTA_UNLIMITED_LIMIT_VALUE,
    resolveAiQuotaThreshold
} from '../src/ai-quota-threshold';

describe('resolveAiQuotaThreshold', () => {
    it('exposes the 80% ratio', () => {
        expect(AI_QUOTA_NEAR_LIMIT_RATIO).toBe(0.8);
    });

    it.each([
        [39, 50, null],
        [40, 50, 80],
        [49, 50, 80],
        [50, 50, 100],
        [51, 50, 100]
    ])('limit 50, used %i -> %s', (used, limit, expected) => {
        expect(resolveAiQuotaThreshold({ used, limit }).threshold).toBe(expected);
    });

    it('limit 1: 0 -> null, 1 -> 100', () => {
        expect(resolveAiQuotaThreshold({ used: 0, limit: 1 }).threshold).toBeNull();
        expect(resolveAiQuotaThreshold({ used: 1, limit: 1 }).threshold).toBe(100);
    });

    it('limit 4: ceil(3.2) = 4 is 100, so 3 is null', () => {
        expect(resolveAiQuotaThreshold({ used: 3, limit: 4 }).threshold).toBeNull();
        expect(resolveAiQuotaThreshold({ used: 4, limit: 4 }).threshold).toBe(100);
    });

    it.each([
        0,
        -3,
        Number.POSITIVE_INFINITY,
        Number.NaN,
        AI_QUOTA_UNLIMITED_LIMIT_VALUE
    ])('limit %s never yields a threshold', (limit) => {
        expect(resolveAiQuotaThreshold({ used: 1_000, limit }).threshold).toBeNull();
    });
});
