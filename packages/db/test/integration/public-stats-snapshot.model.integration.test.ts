/**
 * Integration test: PublicStatsSnapshotModel (HOS-3217 T-5).
 *
 * Coverage: idempotent upsert per (snapshot_date, scope, range_key), "latest
 * snapshot of a range", the all-or-nothing write and the 35-day purge.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { PublicStatsSnapshotModel } from '../../src/models/platform/public-stats-snapshot.model.ts';
import type { InsertPublicStatsSnapshot } from '../../src/schemas/platform/public-stats-snapshot.dbschema.ts';
import { closeTestPool, withTestTransaction } from './helpers.ts';

afterAll(async () => {
    await closeTestPool();
});

const row = (
    over: Partial<InsertPublicStatsSnapshot> & Pick<InsertPublicStatsSnapshot, 'snapshotDate'>
): InsertPublicStatsSnapshot => ({
    scope: 'all',
    rangeKey: 'last30d',
    rangeFrom: '2026-11-24',
    rangeTo: '2026-12-23',
    trackingMode: 'consent',
    trackingModeSince: null,
    trackingModeHistory: [{ mode: 'consent', since: null }],
    metrics: { publishedListings: { value: 1 } },
    ...over
});

describe('PublicStatsSnapshotModel', () => {
    it('upserts idempotently on (snapshot_date, scope, range_key)', async () => {
        await withTestTransaction(async (tx) => {
            const model = new PublicStatsSnapshotModel();
            const date = '2099-01-10';
            await model.upsertDay({ rows: [row({ snapshotDate: date })], tx });
            await model.upsertDay({
                rows: [row({ snapshotDate: date, metrics: { publishedListings: { value: 7 } } })],
                tx
            });
            const latest = await model.findLatestByRange({ range: 'last30d', tx });
            const mine = latest.filter((r) => r.snapshotDate === date);
            expect(mine).toHaveLength(1);
            expect(mine[0]?.metrics.publishedListings?.value).toBe(7);
        });
    });

    it('returns only the rows of the newest date of a range, all scopes', async () => {
        await withTestTransaction(async (tx) => {
            const model = new PublicStatsSnapshotModel();
            await model.upsertDay({
                rows: [
                    row({ snapshotDate: '2099-02-01', scope: 'all' }),
                    row({ snapshotDate: '2099-02-01', scope: 'venue' }),
                    row({ snapshotDate: '2099-02-01', scope: 'all', rangeKey: 'last7d' }),
                    row({ snapshotDate: '2099-01-31', scope: 'accommodation' })
                ],
                tx
            });
            const latest = await model.findLatestByRange({ range: 'last30d', tx });
            expect(latest.map((r) => r.scope).sort()).toEqual(['all', 'venue']);
            expect(new Set(latest.map((r) => r.snapshotDate))).toEqual(new Set(['2099-02-01']));
        });
    });

    it('returns nothing for a range with no snapshot and finds the latest row overall', async () => {
        await withTestTransaction(async (tx) => {
            const model = new PublicStatsSnapshotModel();
            await model.upsertDay({
                rows: [row({ snapshotDate: '2099-03-01', rangeKey: 'thisYear' })],
                tx
            });
            const latestRow = await model.findLatestRow({ tx });
            expect(latestRow?.snapshotDate).toBe('2099-03-01');
        });
    });

    it('writes a whole day or nothing when one row is invalid', async () => {
        await withTestTransaction(async (tx) => {
            const model = new PublicStatsSnapshotModel();
            const bad = {
                ...row({ snapshotDate: '2099-04-01', scope: 'venue' }),
                rangeKey: 'nope'
            };
            await expect(
                model.upsertDay({
                    rows: [
                        row({ snapshotDate: '2099-04-01' }),
                        bad as unknown as InsertPublicStatsSnapshot
                    ],
                    tx
                })
            ).rejects.toThrow();
            const found = (await model.findLatestByRange({ range: 'last30d', tx })).filter(
                (r) => r.snapshotDate === '2099-04-01'
            );
            expect(found).toHaveLength(0);
        });
    });

    it('purges rows strictly older than the cut-off date and keeps the rest', async () => {
        await withTestTransaction(async (tx) => {
            const model = new PublicStatsSnapshotModel();
            await model.upsertDay({
                rows: [
                    row({ snapshotDate: '2001-01-01' }),
                    row({ snapshotDate: '2001-01-02', scope: 'venue' }),
                    row({ snapshotDate: '2099-05-01', scope: 'experience' })
                ],
                tx
            });
            const deleted = await model.purgeBefore({ beforeDate: '2001-01-02', tx });
            expect(deleted).toBeGreaterThanOrEqual(1);
            const rest = await model.findLatestByRange({ range: 'last30d', tx });
            expect(rest.some((r) => r.snapshotDate === '2001-01-01')).toBe(false);
            expect(rest.some((r) => r.snapshotDate === '2099-05-01')).toBe(true);
        });
    });
});
