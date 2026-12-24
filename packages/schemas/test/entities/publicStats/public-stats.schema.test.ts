/**
 * Tests for the public sales stats contracts (HOS-3217 §6.7).
 *
 * @module test/entities/publicStats/public-stats.schema.test
 */

import { describe, expect, it } from 'vitest';
import {
    ARGENTINE_PROVINCE_NAMES,
    DEFAULT_PUBLIC_STATS_RANGE,
    getArgentineProvinceName,
    normalizeArgentineProvinceCode,
    PUBLIC_STAT_METRIC_KEYS,
    PUBLIC_STATS_RANGES,
    PublicStatsConfigValueSchema,
    PublicStatsPreviewRequestSchema,
    PublicStatsPublicMetricSchema,
    PublicStatsPublicResponseSchema,
    PublicStatsRangeQuerySchema,
    PublicStatsRangeSchema,
    PublicStatsScopeSchema,
    PublicStatsSnapshotMetricsSchema
} from '../../../src/index.js';

describe('public stats vocabularies', () => {
    it('lists the 13 metric keys and the 7 ranges', () => {
        expect(PUBLIC_STAT_METRIC_KEYS).toHaveLength(13);
        expect(PUBLIC_STATS_RANGES).toEqual([
            'yesterday',
            'last7d',
            'last30d',
            'thisMonth',
            'lastMonth',
            'last12m',
            'thisYear'
        ]);
    });

    it('accepts the four scopes only', () => {
        for (const scope of ['all', 'accommodation', 'venue', 'experience']) {
            expect(PublicStatsScopeSchema.safeParse(scope).success).toBe(true);
        }
        expect(PublicStatsScopeSchema.safeParse('tourist').success).toBe(false);
    });

    it('defaults the range query to last30d and rejects an unknown range', () => {
        expect(PublicStatsRangeQuerySchema.parse({}).range).toBe(DEFAULT_PUBLIC_STATS_RANGE);
        expect(PublicStatsRangeSchema.safeParse('today').success).toBe(false);
        expect(PublicStatsRangeQuerySchema.safeParse({ range: 'today' }).success).toBe(false);
    });
});

describe('PublicStatsConfigValueSchema', () => {
    const valid = {
        metrics: { visitors: { visible: true, minimum: 100 } },
        hideBelowMinimum: true,
        roundValues: false
    };

    it('accepts a partial metrics record (a missing metric is not visible)', () => {
        expect(PublicStatsConfigValueSchema.safeParse(valid).success).toBe(true);
    });

    it('rejects an unknown metric, a negative or fractional minimum and missing flags', () => {
        expect(
            PublicStatsConfigValueSchema.safeParse({
                ...valid,
                metrics: { nope: { visible: true, minimum: 0 } }
            }).success
        ).toBe(false);
        expect(
            PublicStatsConfigValueSchema.safeParse({
                ...valid,
                metrics: { visitors: { visible: true, minimum: -1 } }
            }).success
        ).toBe(false);
        expect(
            PublicStatsConfigValueSchema.safeParse({
                ...valid,
                metrics: { visitors: { visible: true, minimum: 1.5 } }
            }).success
        ).toBe(false);
        expect(PublicStatsConfigValueSchema.safeParse({ metrics: {} }).success).toBe(false);
    });

    it('requires a strict preview body', () => {
        expect(
            PublicStatsPreviewRequestSchema.safeParse({ config: valid, range: 'last7d' }).success
        ).toBe(true);
        expect(
            PublicStatsPreviewRequestSchema.safeParse({ config: valid, range: 'last7d', extra: 1 })
                .success
        ).toBe(false);
    });
});

describe('PublicStatsSnapshotMetricsSchema (raw shape)', () => {
    it('accepts a partial raw snapshot', () => {
        const result = PublicStatsSnapshotMetricsSchema.safeParse({
            visitors: { value: 5, points: [{ t: '2026-12-01', value: 5 }] },
            countries: { rows: [{ key: 'AR', value: 4 }] }
        });
        expect(result.success).toBe(true);
    });

    it('rejects a ranked list longer than 10 rows and negative counts', () => {
        const rows = Array.from({ length: 11 }, (_, i) => ({ key: `k${i}`, value: i }));
        expect(PublicStatsSnapshotMetricsSchema.safeParse({ countries: { rows } }).success).toBe(
            false
        );
        expect(
            PublicStatsSnapshotMetricsSchema.safeParse({ publishedReviews: { value: -1 } }).success
        ).toBe(false);
    });
});

describe('PublicStatsPublicResponseSchema (strict)', () => {
    it('accepts the empty-state body', () => {
        expect(
            PublicStatsPublicResponseSchema.safeParse({ snapshotDate: null, scopes: {} }).success
        ).toBe(true);
    });

    it('rejects any internal field a metric might carry (minimum, visible)', () => {
        expect(PublicStatsPublicMetricSchema.safeParse({ value: 1, minimum: 5 }).success).toBe(
            false
        );
        expect(PublicStatsPublicMetricSchema.safeParse({ value: 1, visible: true }).success).toBe(
            false
        );
        expect(
            PublicStatsPublicResponseSchema.safeParse({
                snapshotDate: null,
                scopes: {},
                config: {}
            }).success
        ).toBe(false);
    });

    it('requires sharePct on rows', () => {
        expect(
            PublicStatsPublicMetricSchema.safeParse({ rows: [{ key: 'AR', value: 4 }] }).success
        ).toBe(false);
    });
});

describe('Argentine province table', () => {
    it('has the 24 ISO 3166-2 jurisdictions, each named in es, en and pt', () => {
        const codes = Object.keys(ARGENTINE_PROVINCE_NAMES);
        expect(codes).toHaveLength(24);
        for (const code of codes) {
            const names = ARGENTINE_PROVINCE_NAMES[code as keyof typeof ARGENTINE_PROVINCE_NAMES];
            expect(names.es.length).toBeGreaterThan(0);
            expect(names.en.length).toBeGreaterThan(0);
            expect(names.pt.length).toBeGreaterThan(0);
        }
    });

    it('normalizes AR-E, ar-e and E and rejects foreign regions', () => {
        expect(normalizeArgentineProvinceCode({ region: 'AR-E' })).toBe('E');
        expect(normalizeArgentineProvinceCode({ region: 'ar-e' })).toBe('E');
        expect(normalizeArgentineProvinceCode({ region: 'E' })).toBe('E');
        expect(normalizeArgentineProvinceCode({ region: 'US-CA' })).toBeNull();
        expect(normalizeArgentineProvinceCode({ region: '' })).toBeNull();
    });

    it('resolves names by locale', () => {
        expect(getArgentineProvinceName({ region: 'AR-V', locale: 'pt' })).toBe('Terra do Fogo');
        expect(getArgentineProvinceName({ region: 'AR-C', locale: 'en' })).toBe(
            'Buenos Aires City'
        );
        expect(getArgentineProvinceName({ region: 'BR-SP', locale: 'es' })).toBeNull();
    });
});
