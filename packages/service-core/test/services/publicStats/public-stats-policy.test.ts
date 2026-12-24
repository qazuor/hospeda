import type {
    PublicStatMetricKey,
    PublicStatsConfigValue,
    PublicStatsLatestResponse,
    PublicStatsSnapshotMetrics
} from '@repo/schemas';
import { PublicStatsPublicResponseSchema } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    applyPublicStatsPolicy,
    applyPublicStatsPolicyToScope,
    roundDownTwoSignificant
} from '../../../src/services/publicStats/public-stats-policy.js';

const allVisible = (
    overrides: Partial<Record<PublicStatMetricKey, number>> = {},
    flags: Partial<Pick<PublicStatsConfigValue, 'hideBelowMinimum' | 'roundValues'>> = {}
): PublicStatsConfigValue => ({
    metrics: Object.fromEntries(
        (
            [
                'visitors',
                'pageviews',
                'countries',
                'regions',
                'devices',
                'channels',
                'seasonality',
                'publishedListings',
                'inquiries',
                'contactClicks',
                'publishedReviews',
                'topDestinations',
                'topCategories'
            ] as const
        ).map((k) => [k, { visible: true, minimum: overrides[k] ?? 0 }])
    ),
    hideBelowMinimum: flags.hideBelowMinimum ?? true,
    roundValues: flags.roundValues ?? false
});

const day = (n: number) => `2026-12-${String(n).padStart(2, '0')}`;

describe('roundDownTwoSignificant', () => {
    it.each([
        [0, 0],
        [9, 9],
        [99, 99],
        [100, 100],
        [187, 180],
        [999, 990],
        [1000, 1000],
        [1999, 1900],
        [2347, 2300],
        [12345, 12000],
        [99999, 99000]
    ])('%i rounds to %i', (value, expected) => {
        expect(roundDownTwoSignificant({ value })).toBe(expected);
    });
});

describe('applyPublicStatsPolicyToScope: visibility', () => {
    const metrics: PublicStatsSnapshotMetrics = {
        visitors: { value: 500, points: [{ t: day(1), value: 500 }] },
        publishedListings: { value: 40 }
    };

    it('omits a metric with visible=false (the key does not exist)', () => {
        const config = allVisible();
        config.metrics.visitors = { visible: false, minimum: 0 };
        const out = applyPublicStatsPolicyToScope({ metrics, config });
        expect('visitors' in out).toBe(false);
        expect(out.publishedListings).toEqual({ value: 40 });
    });

    it('treats a metric with no config entry as hidden (fail closed)', () => {
        const out = applyPublicStatsPolicyToScope({
            metrics,
            config: { metrics: {}, hideBelowMinimum: false, roundValues: false }
        });
        expect(out).toEqual({});
    });
});

describe('applyPublicStatsPolicyToScope: minimums', () => {
    it('hides a number below its minimum and keeps one equal to it', () => {
        const config = allVisible({ publishedReviews: 100, publishedListings: 100 });
        const out = applyPublicStatsPolicyToScope({
            metrics: { publishedReviews: { value: 80 }, publishedListings: { value: 100 } },
            config
        });
        expect('publishedReviews' in out).toBe(false);
        expect(out.publishedListings).toEqual({ value: 100 });
    });

    it('drops a row under the minimum and keeps the others (AC-7)', () => {
        const out = applyPublicStatsPolicyToScope({
            metrics: {
                countries: {
                    rows: [
                        { key: 'AR', value: 500 },
                        { key: 'UY', value: 100 },
                        { key: 'CL', value: 60 }
                    ]
                }
            },
            config: allVisible({ countries: 100 })
        });
        expect(out.countries?.rows?.map((r) => r.key)).toEqual(['AR', 'UY']);
    });

    it('hides a rows metric whose rows all fall under the minimum (never an empty table)', () => {
        const out = applyPublicStatsPolicyToScope({
            metrics: { devices: { rows: [{ key: 'mobile', value: 5 }] } },
            config: allVisible({ devices: 10 })
        });
        expect('devices' in out).toBe(false);
    });

    it('hides a rows metric whose total is under the minimum', () => {
        const out = applyPublicStatsPolicyToScope({
            metrics: {
                channels: {
                    rows: [
                        { key: 'search', value: 30 },
                        { key: 'social', value: 30 }
                    ]
                }
            },
            config: allVisible({ channels: 100 })
        });
        expect('channels' in out).toBe(false);
    });

    it('drops a single series point under the minimum (no value under it appears)', () => {
        const out = applyPublicStatsPolicyToScope({
            metrics: {
                visitors: {
                    value: 600,
                    points: [
                        { t: day(1), value: 300 },
                        { t: day(2), value: 40 },
                        { t: day(3), value: 260 }
                    ]
                }
            },
            config: allVisible({ visitors: 100 })
        });
        expect(out.visitors?.points?.map((p) => p.t)).toEqual([day(1), day(3)]);
    });

    it('ignores minimums when hideBelowMinimum is off', () => {
        const out = applyPublicStatsPolicyToScope({
            metrics: { publishedReviews: { value: 3 } },
            config: allVisible({ publishedReviews: 100 }, { hideBelowMinimum: false })
        });
        expect(out.publishedReviews).toEqual({ value: 3 });
    });

    it('compares the minimum against the published (rounded) value', () => {
        // 2350 rounds to 2300, below the 2340 minimum: the 2300 must not appear.
        const out = applyPublicStatsPolicyToScope({
            metrics: { publishedListings: { value: 2350 } },
            config: allVisible({ publishedListings: 2340 }, { roundValues: true })
        });
        expect('publishedListings' in out).toBe(false);
    });

    it('contactClicks keeps its total when only a by-type row falls under the minimum', () => {
        const out = applyPublicStatsPolicyToScope({
            metrics: {
                contactClicks: {
                    value: 205,
                    rows: [
                        { key: 'WHATSAPP_CLICK', value: 200 },
                        { key: 'PHONE_CLICK', value: 5 }
                    ]
                }
            },
            config: allVisible({ contactClicks: 100 })
        });
        expect(out.contactClicks?.value).toBe(205);
        expect(out.contactClicks?.rows?.map((r) => r.key)).toEqual(['WHATSAPP_CLICK']);
    });
});

describe('applyPublicStatsPolicyToScope: rounding', () => {
    it('rounds numbers, points and rows and flags only what changed', () => {
        const out = applyPublicStatsPolicyToScope({
            metrics: {
                visitors: {
                    value: 2347,
                    points: [
                        { t: day(1), value: 187 },
                        { t: day(2), value: 99 }
                    ]
                }
            },
            config: allVisible({}, { roundValues: true })
        });
        expect(out.visitors).toEqual({
            value: 2300,
            approximate: true,
            points: [
                { t: day(1), value: 180, approximate: true },
                { t: day(2), value: 99 }
            ]
        });
    });

    it('leaves exact values alone with roundValues off', () => {
        const out = applyPublicStatsPolicyToScope({
            metrics: { publishedListings: { value: 2347 } },
            config: allVisible()
        });
        expect(out.publishedListings).toEqual({ value: 2347 });
    });

    it('computes sharePct over the exact values of the PUBLISHED rows, BEFORE rounding', () => {
        const out = applyPublicStatsPolicyToScope({
            metrics: {
                countries: {
                    rows: [
                        { key: 'AR', value: 750 },
                        { key: 'UY', value: 250 }
                    ]
                }
            },
            config: allVisible({}, { roundValues: true })
        });
        expect(out.countries?.rows).toEqual([
            { key: 'AR', value: 750, sharePct: 75 },
            { key: 'UY', value: 250, sharePct: 25 }
        ]);
        const odd = applyPublicStatsPolicyToScope({
            metrics: {
                countries: {
                    rows: [
                        { key: 'AR', value: 1999 },
                        { key: 'UY', value: 1 }
                    ]
                }
            },
            config: allVisible({}, { roundValues: true })
        });
        // 1999 -> 1900 but the share is 1999/2000 = 100% (95% if computed after rounding).
        expect(odd.countries?.rows?.[0]).toEqual({
            key: 'AR',
            value: 1900,
            approximate: true,
            sharePct: 100
        });
    });
});

describe('applyPublicStatsPolicyToScope: shares and hidden rows', () => {
    it('never lets the shares reveal a hidden row through the remainder', () => {
        const out = applyPublicStatsPolicyToScope({
            metrics: {
                countries: {
                    rows: [
                        { key: 'AR', value: 600 },
                        { key: 'UY', value: 200 },
                        // Hidden: under the minimum of 100.
                        { key: 'CL', value: 90 },
                        { key: 'PE', value: 10 }
                    ]
                }
            },
            config: allVisible({ countries: 100 })
        });
        expect(out.countries?.rows).toEqual([
            { key: 'AR', value: 600, sharePct: 75 },
            { key: 'UY', value: 200, sharePct: 25 }
        ]);
        // The published shares add up to 100: nothing is left over to subtract.
        const total = out.countries?.rows?.reduce((acc, r) => acc + r.sharePct, 0);
        expect(total).toBe(100);
    });

    it('applies the same rule to contact clicks', () => {
        const out = applyPublicStatsPolicyToScope({
            metrics: {
                contactClicks: {
                    value: 130,
                    rows: [
                        { key: 'WHATSAPP_CLICK', value: 120 },
                        { key: 'PHONE_CLICK', value: 10 }
                    ]
                }
            },
            config: allVisible({ contactClicks: 100 })
        });
        expect(out.contactClicks?.rows).toEqual([
            { key: 'WHATSAPP_CLICK', value: 120, sharePct: 100 }
        ]);
    });
});

describe('applyPublicStatsPolicyToScope: seasonality', () => {
    const months = (n: number) =>
        Array.from({ length: n }, (_, i) => ({
            t: `2026-${String((i % 12) + 1).padStart(2, '0')}`,
            value: 100 + i
        }));

    it('is hidden with fewer than 12 months with data', () => {
        const out = applyPublicStatsPolicyToScope({
            metrics: { seasonality: { points: months(11) } },
            config: allVisible()
        });
        expect('seasonality' in out).toBe(false);
    });

    it('does not count empty months as data', () => {
        const points = months(12).map((p, i) => (i < 3 ? { ...p, value: 0 } : p));
        const out = applyPublicStatsPolicyToScope({
            metrics: { seasonality: { points } },
            config: allVisible()
        });
        expect('seasonality' in out).toBe(false);
    });

    it('is emitted with 12 months with data', () => {
        const out = applyPublicStatsPolicyToScope({
            metrics: { seasonality: { points: months(12) } },
            config: allVisible()
        });
        expect(out.seasonality?.points).toHaveLength(12);
    });
});

describe('applyPublicStatsPolicy: whole response', () => {
    const snapshot: PublicStatsLatestResponse = {
        snapshotDate: '2026-12-23',
        generatedAt: '2026-12-24T05:50:00.000Z',
        range: { key: 'last30d', from: '2026-11-24', to: '2026-12-23' },
        trackingModeHistory: [{ mode: 'consent', since: null }],
        scopes: {
            all: { visitors: { value: 2347, points: [{ t: day(1), value: 2347 }] } },
            venue: { visitors: { value: 5, points: [] } }
        }
    };

    it('returns the empty state for no snapshot (AC-11)', () => {
        const out = applyPublicStatsPolicy({
            snapshot: { snapshotDate: null, scopes: {} },
            config: allVisible()
        });
        expect(out).toEqual({ snapshotDate: null, scopes: {} });
    });

    it('returns no metrics for an empty config (AC-9) and leaves the scopes out', () => {
        const out = applyPublicStatsPolicy({
            snapshot,
            config: { metrics: {}, hideBelowMinimum: true, roundValues: true }
        });
        expect(out.scopes).toEqual({});
        expect(out.snapshotDate).toBe('2026-12-23');
    });

    it('produces a body that satisfies the strict public schema', () => {
        const out = applyPublicStatsPolicy({
            snapshot,
            config: allVisible({}, { roundValues: true })
        });
        expect(PublicStatsPublicResponseSchema.safeParse(out).success).toBe(true);
        expect(out.scopes.all?.visitors?.value).toBe(2300);
        expect(out.trackingModeHistory).toEqual([{ mode: 'consent', since: null }]);
    });

    it('never serializes a config field', () => {
        const text = JSON.stringify(
            applyPublicStatsPolicy({ snapshot, config: allVisible({ visitors: 7 }) })
        );
        expect(text).not.toContain('minimum');
        expect(text).not.toContain('visible');
        expect(text).not.toContain('hideBelowMinimum');
    });
});

describe('no exact value leaks when rounding is on (R-1)', () => {
    /** Exact values that rounding changes, each distinctive enough to grep in the body. */
    const exactSecrets = [2347, 12345, 187, 1999, 99999, 4567, 8765];

    it('does not contain any exact value that differs from its rounded form', () => {
        const snapshot: PublicStatsLatestResponse = {
            snapshotDate: '2026-12-23',
            scopes: {
                all: {
                    visitors: {
                        value: 12345,
                        points: [
                            { t: day(1), value: 2347 },
                            { t: day(2), value: 187 }
                        ]
                    },
                    pageviews: { value: 99999, points: [{ t: day(3), value: 1999 }] },
                    countries: {
                        rows: [
                            { key: 'AR', value: 4567 },
                            { key: 'UY', value: 8765 }
                        ]
                    },
                    contactClicks: { value: 8765, rows: [{ key: 'WHATSAPP_CLICK', value: 4567 }] }
                }
            }
        };
        const body = JSON.stringify(
            applyPublicStatsPolicy({ snapshot, config: allVisible({}, { roundValues: true }) })
        );
        for (const exact of exactSecrets) {
            expect(body).not.toMatch(new RegExp(`(?<![\\d])${exact}(?![\\d])`));
        }
        // And the rounded forms are there, so the check is not vacuous.
        for (const rounded of [12000, 2300, 180, 99000, 1900, 4500, 8700]) {
            expect(body).toMatch(new RegExp(`(?<![\\d])${rounded}(?![\\d])`));
        }
    });

    it('does contain the exact values with rounding off (the test can fail)', () => {
        const body = JSON.stringify(
            applyPublicStatsPolicy({
                snapshot: {
                    snapshotDate: '2026-12-23',
                    scopes: { all: { publishedListings: { value: 2347 } } }
                },
                config: allVisible()
            })
        );
        expect(body).toMatch(/(?<![\d])2347(?![\d])/);
    });
});
