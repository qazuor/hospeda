import { PUBLIC_STAT_METRIC_KEYS, type PublicStatsLatestResponse } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    configToFormValues,
    exactValueOf,
    formValuesToConfig,
    isSnapshotStale
} from '../public-stats-config-form';

describe('configToFormValues', () => {
    it('reads a missing row, and a missing metric entry, as hidden (fail closed)', () => {
        const empty = configToFormValues({ config: null });
        for (const key of PUBLIC_STAT_METRIC_KEYS) {
            expect(empty.metrics[key]).toEqual({ visible: false, minimum: 0 });
        }
        const partial = configToFormValues({
            config: {
                metrics: { visitors: { visible: true, minimum: 50 } },
                hideBelowMinimum: false,
                roundValues: false
            }
        });
        expect(partial.metrics.visitors).toEqual({ visible: true, minimum: 50 });
        expect(partial.metrics.pageviews).toEqual({ visible: false, minimum: 0 });
        expect(partial.hideBelowMinimum).toBe(false);
        expect(partial.roundValues).toBe(false);
    });
});

describe('formValuesToConfig', () => {
    it('round-trips a valid form and rejects a negative or fractional minimum', () => {
        const values = configToFormValues({ config: null });
        const ok = formValuesToConfig({ values });
        expect(ok.ok).toBe(true);
        const bad = formValuesToConfig({
            values: {
                ...values,
                metrics: { ...values.metrics, visitors: { visible: true, minimum: -1 } }
            }
        });
        expect(bad.ok).toBe(false);
        const fraction = formValuesToConfig({
            values: {
                ...values,
                metrics: { ...values.metrics, visitors: { visible: true, minimum: 1.5 } }
            }
        });
        expect(fraction.ok).toBe(false);
    });
});

describe('exactValueOf', () => {
    const snapshot = {
        snapshotDate: '2026-12-23',
        scopes: {
            all: {
                visitors: { value: 1234, points: [] },
                countries: {
                    rows: [
                        { key: 'AR', value: 10 },
                        { key: 'UY', value: 5 }
                    ]
                },
                seasonality: { points: [{ t: '2026-01', value: 1 }] }
            }
        }
    } as unknown as PublicStatsLatestResponse;

    it('returns the value, the sum of rows, the point count, or null', () => {
        expect(exactValueOf({ snapshot, key: 'visitors' })).toBe(1234);
        expect(exactValueOf({ snapshot, key: 'countries' })).toBe(15);
        expect(exactValueOf({ snapshot, key: 'seasonality' })).toBe(1);
        expect(exactValueOf({ snapshot, key: 'pageviews' })).toBeNull();
        expect(exactValueOf({ snapshot: undefined, key: 'visitors' })).toBeNull();
    });
});

describe('isSnapshotStale', () => {
    const now = new Date('2026-12-25T12:00:00Z');
    it('flags a snapshot older than 2 days and not a recent or absent one', () => {
        expect(isSnapshotStale({ snapshotDate: '2026-12-24', now })).toBe(false);
        expect(isSnapshotStale({ snapshotDate: '2026-12-22', now })).toBe(true);
        expect(isSnapshotStale({ snapshotDate: null, now })).toBe(false);
    });
});
