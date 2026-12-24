/**
 * Tests for the access-link and detailed-mode contracts (HOS-3217 F2, §6.12).
 *
 * @module test/entities/publicStats/public-stats-access.schema.test
 */

import { describe, expect, it } from 'vitest';
import {
    DEFAULT_PUBLIC_STATS_ACCESS_EXPIRY_DAYS,
    PUBLIC_STATS_DETAIL_METRIC_KEYS,
    PublicStatsAccessLinkCreateSchema,
    PublicStatsAccessQueryRequestSchema,
    PublicStatsAccessSessionRequestSchema,
    PublicStatsDateSchema,
    PublicStatsDetailMetricSchema,
    PublicStatsDetailResponseSchema
} from '../../../src/index.js';

describe('PublicStatsAccessLinkCreateSchema', () => {
    it('defaults the expiry to 30 days and trims the label', () => {
        const parsed = PublicStatsAccessLinkCreateSchema.parse({ label: '  Hotel Sol  ' });
        expect(parsed).toEqual({
            label: 'Hotel Sol',
            expiresInDays: DEFAULT_PUBLIC_STATS_ACCESS_EXPIRY_DAYS
        });
    });

    it.each([7, 30, 90, 180])('accepts %i days', (days) => {
        expect(
            PublicStatsAccessLinkCreateSchema.safeParse({ label: 'x', expiresInDays: days }).success
        ).toBe(true);
    });

    it.each([0, 1, 31, 365, 7.5])('rejects %s days', (days) => {
        expect(
            PublicStatsAccessLinkCreateSchema.safeParse({ label: 'x', expiresInDays: days }).success
        ).toBe(false);
    });

    it('rejects an empty or blank label', () => {
        expect(PublicStatsAccessLinkCreateSchema.safeParse({ label: '   ' }).success).toBe(false);
        expect(PublicStatsAccessLinkCreateSchema.safeParse({}).success).toBe(false);
    });
});

describe('PublicStatsAccessSessionRequestSchema', () => {
    it('accepts any non-empty short string so a wrong-looking token is a 404, not a 400', () => {
        expect(PublicStatsAccessSessionRequestSchema.safeParse({ token: 'nope' }).success).toBe(
            true
        );
    });

    it('rejects a missing, empty or oversized token', () => {
        expect(PublicStatsAccessSessionRequestSchema.safeParse({}).success).toBe(false);
        expect(PublicStatsAccessSessionRequestSchema.safeParse({ token: '' }).success).toBe(false);
        expect(
            PublicStatsAccessSessionRequestSchema.safeParse({ token: 'a'.repeat(201) }).success
        ).toBe(false);
    });
});

describe('PublicStatsAccessQueryRequestSchema', () => {
    const base = { token: 't', scope: 'all', from: '2026-01-01', to: '2026-12-31' } as const;

    it('refuses 367 days and accepts 365 and 366', () => {
        expect(
            PublicStatsAccessQueryRequestSchema.safeParse({ ...base, to: '2027-01-02' }).success
        ).toBe(false);
        expect(
            PublicStatsAccessQueryRequestSchema.safeParse({ ...base, to: '2026-12-31' }).success
        ).toBe(true);
        // 2028 is a leap year: 366 days is the longest allowed.
        expect(
            PublicStatsAccessQueryRequestSchema.safeParse({
                ...base,
                from: '2028-01-01',
                to: '2028-12-31'
            }).success
        ).toBe(true);
    });

    it('rejects from after to, bad dates and an unknown scope', () => {
        expect(
            PublicStatsAccessQueryRequestSchema.safeParse({
                ...base,
                from: '2026-02-01',
                to: '2026-01-01'
            }).success
        ).toBe(false);
        expect(
            PublicStatsAccessQueryRequestSchema.safeParse({ ...base, from: '01/01/2026' }).success
        ).toBe(false);
        expect(
            PublicStatsAccessQueryRequestSchema.safeParse({ ...base, scope: 'tourist' }).success
        ).toBe(false);
    });
});

describe('detail response contract', () => {
    it('extends the 13 public keys with 7 detail-only ones', () => {
        expect(PUBLIC_STATS_DETAIL_METRIC_KEYS).toHaveLength(20);
    });

    it('is strict: a stray field (a leaked minimum) is refused', () => {
        expect(PublicStatsDetailMetricSchema.safeParse({ value: 3, minimum: 10 }).success).toBe(
            false
        );
        expect(
            PublicStatsDetailMetricSchema.safeParse({ value: 3, approximate: true }).success
        ).toBe(false);
    });

    it('accepts a full response', () => {
        const parsed = PublicStatsDetailResponseSchema.safeParse({
            scope: 'all',
            from: '2026-12-01',
            to: '2026-12-10',
            unit: 'day',
            generatedAt: '2026-12-24T10:00:00.000Z',
            degraded: false,
            trackingModeHistory: [],
            metrics: {
                visitors: { value: 2347, points: [{ t: '2026-12-01', value: 12 }] },
                pages: { rows: [{ key: '/es/', value: 5, sharePct: 100 }] }
            }
        });
        expect(parsed.success).toBe(true);
    });
});

describe('PublicStatsDateSchema (real calendar dates only)', () => {
    it.each([
        '2026-02-30',
        '2026-13-01',
        '2026-00-10',
        '2026-04-31',
        '2026-01-32',
        '2025-02-29'
    ])('rejects %s, which Date.parse would roll over or reject', (value) => {
        expect(PublicStatsDateSchema.safeParse(value).success).toBe(false);
    });

    it.each(['2026-02-28', '2024-02-29', '2026-12-31', '2026-01-01'])('accepts %s', (value) => {
        expect(PublicStatsDateSchema.safeParse(value).success).toBe(true);
    });

    it('is enforced by the detailed query request', () => {
        const base = { token: 'hst_x', scope: 'all', from: '2026-02-01', to: '2026-02-10' };
        expect(PublicStatsAccessQueryRequestSchema.safeParse(base).success).toBe(true);
        expect(
            PublicStatsAccessQueryRequestSchema.safeParse({ ...base, to: '2026-02-30' }).success
        ).toBe(false);
        expect(
            PublicStatsAccessQueryRequestSchema.safeParse({ ...base, from: '2026-13-01' }).success
        ).toBe(false);
    });
});
