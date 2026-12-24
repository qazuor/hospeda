import type { PublicStatsTrackingModeEntry } from '@repo/schemas';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import { PublicStatsService } from '../../../src/services/publicStats/public-stats.service.js';
import type {
    PublicStatsDbMetrics,
    PublicStatsDbPort,
    PublicStatsUmamiPort
} from '../../../src/services/publicStats/public-stats-ports.js';
import {
    buildChannelRows,
    buildRegionRows,
    classifyReferrer,
    composePublicStatsSnapshot,
    isRejectedFilterError,
    PUBLIC_STATS_PROBE_PREFIX,
    PublicStatsSnapshotError
} from '../../../src/services/publicStats/public-stats-snapshot-composer.js';

const NOW = new Date('2026-12-24T08:00:00.000Z'); // 05:00 in Buenos Aires, snapshotDate 2026-12-23
const logger = { warn: vi.fn() };

const dbMetrics = (over: Partial<PublicStatsDbMetrics> = {}): PublicStatsDbMetrics => ({
    publishedListings: 12,
    inquiries: { value: 3, points: [{ t: '2026-12-01', value: 3 }] },
    contactClicks: {
        rows: [
            { key: 'WHATSAPP_CLICK', value: 5 },
            { key: 'PHONE_CLICK', value: 2 }
        ],
        granularity: 'day'
    },
    publishedReviews: 4,
    topDestinations: { rows: [{ key: 'Colón', value: 9 }], granularity: 'day' },
    topCategories: { rows: [{ key: 'HOUSE', value: 7 }], granularity: 'day' },
    ...over
});

function fakeUmami(over: Partial<PublicStatsUmamiPort> = {}): PublicStatsUmamiPort {
    return {
        getStats: vi.fn(async ({ window, pathSegment }) =>
            pathSegment?.startsWith(PUBLIC_STATS_PROBE_PREFIX)
                ? { visitors: 0, pageviews: 0, visits: 0 }
                : {
                      // Each window and vertical returns a DIFFERENT, non-additive number.
                      visitors:
                          Number(window.to.slice(8, 10)) +
                          Number(window.from.slice(8, 10)) +
                          (pathSegment ? 1 : 100),
                      pageviews: pathSegment ? 40 : 400,
                      visits: 50
                  }
        ),
        getSeries: vi.fn(async () => ({
            visitors: [{ t: '2026-12-01', value: 2 }],
            pageviews: [{ t: '2026-12-01', value: 5 }]
        })),
        getBreakdown: vi.fn(async ({ dimension }) =>
            dimension === 'referrer'
                ? [
                      { key: 'www.google.com', value: 20 },
                      { key: 'facebook.com', value: 10 }
                  ]
                : dimension === 'region'
                  ? [{ key: 'AR-E', value: 8 }]
                  : [{ key: 'x', value: 1 }]
        ),
        getPathPageviews: vi.fn(async () => 33),
        ...over
    };
}

const db: PublicStatsDbPort = { readMetrics: vi.fn(async () => dbMetrics()) };
const noSleep = async () => undefined;

const compose = (
    umami: PublicStatsUmamiPort,
    previousHistory: PublicStatsTrackingModeEntry[] = []
) =>
    composePublicStatsSnapshot({
        now: NOW,
        umami,
        db,
        trackingMode: { mode: 'consent', since: new Date('2026-12-01T00:00:00.000Z') },
        previousHistory,
        logger,
        sleep: noSleep
    });

describe('composePublicStatsSnapshot', () => {
    it('writes 4 scopes x 7 ranges for yesterday with mode and history (AC-1)', async () => {
        const out = await compose(fakeUmami());
        expect(out.snapshotDate).toBe('2026-12-23');
        expect(out.rows).toHaveLength(28);
        expect(new Set(out.rows.map((r) => `${r.scope}/${r.range.key}`)).size).toBe(28);
        for (const row of out.rows) {
            expect(row.snapshotDate).toBe('2026-12-23');
            expect(row.trackingMode).toBe('consent');
            expect(row.trackingModeSince).toBe('2026-12-01T00:00:00.000Z');
            expect(row.trackingModeHistory).toEqual([
                { mode: 'consent', since: '2026-12-01T00:00:00.000Z' }
            ]);
            expect(row.range.from <= row.range.to).toBe(true);
        }
    });

    it('asks Umami for each range window directly, never summing daily rows (AC-3)', async () => {
        const umami = fakeUmami();
        const out = await compose(umami);
        const last30 = out.rows.find((r) => r.scope === 'all' && r.range.key === 'last30d');
        expect(umami.getStats).toHaveBeenCalledWith({
            window: { from: '2026-11-24', to: '2026-12-23' }
        });
        // 23 + 24 + 100 comes from that window's own answer.
        expect(last30?.metrics.visitors?.value).toBe(23 + 24 + 100);
        const yesterday = out.rows.find((r) => r.scope === 'all' && r.range.key === 'yesterday');
        expect(yesterday?.metrics.visitors?.value).toBe(23 + 23 + 100);
    });

    it('carries the history forward and appends an entry when the mode changes', async () => {
        const previous: PublicStatsTrackingModeEntry[] = [
            { mode: 'all', since: '2026-10-01T00:00:00.000Z' }
        ];
        const out = await compose(fakeUmami(), previous);
        expect(out.rows[0]?.trackingModeHistory).toEqual([
            { mode: 'all', since: '2026-10-01T00:00:00.000Z' },
            { mode: 'consent', since: '2026-12-01T00:00:00.000Z' }
        ]);
        const same = await compose(fakeUmami(), [
            { mode: 'consent', since: '2026-11-01T00:00:00.000Z' }
        ]);
        expect(same.rows[0]?.trackingModeHistory).toHaveLength(1);
    });

    it('maps DB metrics, channels and provinces into the raw shape', async () => {
        const out = await compose(fakeUmami());
        const all = out.rows.find((r) => r.scope === 'all' && r.range.key === 'last30d')?.metrics;
        expect(all?.publishedListings).toEqual({ value: 12 });
        expect(all?.contactClicks?.value).toBe(7);
        expect(all?.topDestinations?.rows[0]?.key).toBe('Colón');
        // search 20, social 10, direct = 50 visits - 30 referred = 20 (ties sort by key).
        expect(all?.channels?.rows).toEqual([
            { key: 'direct', value: 20 },
            { key: 'search', value: 20 },
            { key: 'social', value: 10 }
        ]);
        expect(all?.regions?.rows).toEqual([{ key: 'AR-E', value: 8 }]);
        const venue = out.rows.find(
            (r) => r.scope === 'venue' && r.range.key === 'last30d'
        )?.metrics;
        expect(venue?.topDestinations).toBeUndefined();
    });

    it('fails the whole run when Umami keeps failing, after retrying twice (AC-2)', async () => {
        const getStats = vi.fn(async () => {
            throw Object.assign(new Error('Umami responded 502'), { kind: 'http', status: 502 });
        });
        await expect(compose(fakeUmami({ getStats }))).rejects.toBeInstanceOf(
            PublicStatsSnapshotError
        );
        // 1 attempt + 2 retries for the first read that failed for good.
        expect(getStats.mock.calls.length).toBeGreaterThanOrEqual(3);
    });

    it('recovers when a read fails once and then works', async () => {
        let calls = 0;
        const base = fakeUmami();
        const umami = fakeUmami({
            getStats: vi.fn(async (args) => {
                calls += 1;
                if (calls === 1) throw Object.assign(new Error('timeout'), { kind: 'timeout' });
                return base.getStats(args);
            })
        });
        const out = await compose(umami);
        expect(out.rows).toHaveLength(28);
    });

    const expectDegraded = (out: Awaited<ReturnType<typeof compose>>, scopes: string[]) => {
        expect([...out.degradedScopes].sort()).toEqual(scopes);
        for (const scope of scopes) {
            const rows = out.rows.filter((r) => r.scope === scope);
            expect(rows).toHaveLength(7);
            for (const row of rows) {
                expect(row.metrics.visitors).toBeUndefined();
                expect(row.metrics.pageviews).toEqual({ value: 33, points: [] });
                expect(row.metrics.countries).toBeUndefined();
                // The DB metrics are unaffected.
                expect(row.metrics.publishedListings).toEqual({ value: 12 });
            }
        }
    };

    it('degrades EVERY vertical, in every range, when the probe finds the filter rejected; logged once', async () => {
        logger.warn.mockClear();
        const base = fakeUmami();
        const getStats = vi.fn(async (args: Parameters<PublicStatsUmamiPort['getStats']>[0]) => {
            if (args.pathSegment !== undefined) {
                throw Object.assign(new Error('Umami responded 400'), {
                    kind: 'http',
                    status: 400
                });
            }
            return base.getStats(args);
        });
        const out = await compose(fakeUmami({ getStats }));
        expectDegraded(out, ['accommodation', 'experience', 'venue']);
        expect(logger.warn).toHaveBeenCalledTimes(1);
        // A rejected filter is final: one probe call, no retries.
        expect(getStats.mock.calls.filter(([a]) => a.pathSegment !== undefined)).toHaveLength(1);
        const all = out.rows.find((r) => r.scope === 'all' && r.range.key === 'last30d');
        expect(all?.metrics.visitors).toBeDefined();
    });

    it('degrades every vertical when the probe path (which cannot exist) answers the whole site', async () => {
        const base = fakeUmami();
        const umami = fakeUmami({
            getStats: vi.fn(async (args) => ({
                ...(await base.getStats({ window: args.window })),
                visits: 50
            }))
        });
        expectDegraded(await compose(umami), ['accommodation', 'experience', 'venue']);
    });

    it('trusts a working filter even when a vertical equals the whole site on a low-traffic day', async () => {
        const umami = fakeUmami({
            // Every real query, vertical or not, returns the same tiny numbers: a coincidence.
            getStats: vi.fn(async (args) =>
                args.pathSegment?.startsWith(PUBLIC_STATS_PROBE_PREFIX)
                    ? { visitors: 0, pageviews: 0, visits: 0 }
                    : { visitors: 3, pageviews: 7, visits: 4 }
            )
        });
        const out = await compose(umami);
        expect(out.degradedScopes).toEqual([]);
        const venue = out.rows.find((r) => r.scope === 'venue' && r.range.key === 'last30d');
        expect(venue?.metrics.visitors?.value).toBe(3);
    });

    it('decides once before the fan-out: the probe is the first Umami read', async () => {
        const umami = fakeUmami();
        await compose(umami);
        const first = (umami.getStats as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];
        expect(first.pathSegment).toMatch(/^__probe_[0-9a-f-]{36}__$/);
        expect(first.window.from <= first.window.to).toBe(true);
    });

    it('uses a different random probe segment on every run, or the injected one', async () => {
        const first = fakeUmami();
        const second = fakeUmami();
        await compose(first);
        await compose(second);
        const seg = (u: PublicStatsUmamiPort) =>
            (u.getStats as ReturnType<typeof vi.fn>).mock.calls[0]?.[0].pathSegment;
        expect(seg(first)).not.toBe(seg(second));
        const injected = fakeUmami();
        await composePublicStatsSnapshot({
            now: NOW,
            umami: injected,
            db,
            trackingMode: { mode: 'consent', since: null },
            previousHistory: [],
            logger,
            sleep: noSleep,
            probeSegment: '__probe_fixed__'
        });
        expect(seg(injected)).toBe('__probe_fixed__');
    });

    it('still honours the filter when someone poisons the probe path with a few hits', async () => {
        const base = fakeUmami();
        const umami = fakeUmami({
            getStats: vi.fn(async (args) =>
                args.pathSegment?.startsWith(PUBLIC_STATS_PROBE_PREFIX)
                    ? { visitors: 2, pageviews: 3, visits: 2 }
                    : base.getStats(args)
            )
        });
        expect((await compose(umami)).degradedScopes).toEqual([]);
    });

    it('treats a probe that mirrors the whole site as an ignored filter', async () => {
        const base = fakeUmami();
        const umami = fakeUmami({
            getStats: vi.fn(async (args) =>
                args.pathSegment?.startsWith(PUBLIC_STATS_PROBE_PREFIX)
                    ? { visitors: 100, pageviews: 400, visits: 50 }
                    : base.getStats(args)
            )
        });
        expect((await compose(umami)).degradedScopes.length).toBe(3);
    });

    it('aborts the run when the probe fails for a transient reason (nothing is degraded silently)', async () => {
        const umami = fakeUmami({
            getStats: vi.fn(async () => {
                throw Object.assign(new Error('timeout'), { kind: 'timeout' });
            })
        });
        await expect(compose(umami)).rejects.toBeInstanceOf(PublicStatsSnapshotError);
    });
});

describe('isRejectedFilterError', () => {
    it('is true for 4xx and schema errors, false for outages and timeouts', () => {
        expect(isRejectedFilterError({ kind: 'http', status: 400 })).toBe(true);
        expect(isRejectedFilterError({ kind: 'schema' })).toBe(true);
        expect(isRejectedFilterError({ kind: 'http', status: 503 })).toBe(false);
        expect(isRejectedFilterError({ kind: 'timeout' })).toBe(false);
        expect(isRejectedFilterError(new Error('x'))).toBe(false);
    });
});

describe('classification helpers', () => {
    it('classifies referrers', () => {
        expect(classifyReferrer({ domain: 'www.google.com.ar' })).toBe('search');
        expect(classifyReferrer({ domain: 'l.instagram.com' })).toBe('social');
        expect(classifyReferrer({ domain: 't.co' })).toBe('social');
        expect(classifyReferrer({ domain: 'blog.example.org' })).toBe('referral');
        expect(classifyReferrer({ domain: 'hospeda.com.ar' })).toBe('direct');
    });

    it('derives direct traffic from the visits not explained by referrers', () => {
        const rows = buildChannelRows({
            referrers: [{ key: 'google.com', value: 30 }],
            visits: 100
        });
        expect(rows).toEqual([
            { key: 'direct', value: 70 },
            { key: 'search', value: 30 }
        ]);
        expect(
            buildChannelRows({ referrers: [{ key: 'google.com', value: 30 }], visits: null })
        ).toEqual([{ key: 'search', value: 30 }]);
    });

    it('keeps Argentine provinces under AR-X and merges spellings, or falls back to raw rows', () => {
        expect(
            buildRegionRows({
                regions: [
                    { key: 'AR-E', value: 5 },
                    { key: 'E', value: 3 },
                    { key: 'US-CA', value: 99 }
                ]
            })
        ).toEqual([{ key: 'AR-E', value: 8 }]);
        expect(buildRegionRows({ regions: [{ key: 'US-CA', value: 4 }] })).toEqual([
            { key: 'US-CA', value: 4 }
        ]);
    });
});

describe('PublicStatsService', () => {
    const makeService = () => {
        const snapshots = {
            findLatestRow: vi.fn(async () => undefined),
            findLatestByRange: vi.fn(async () => []),
            upsertDay: vi.fn(async ({ rows }: { rows: unknown[] }) => rows.length),
            purgeBefore: vi.fn(async () => 4)
        };
        const settingsModel = { findByKey: vi.fn(async () => undefined) };
        const settingsService = {
            getTrackingModeState: vi.fn(async () => ({ mode: 'consent' as const, since: null }))
        };
        const service = new PublicStatsService(
            { logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() } as never },
            { snapshots, settingsModel, settingsService } as never
        );
        return { service, snapshots, settingsModel };
    };

    it('writes the 28 rows in one call and purges after the retention cut-off', async () => {
        const { service, snapshots } = makeService();
        const result = await service.generateSnapshot({ now: NOW, umami: fakeUmami(), db });
        expect(result).toMatchObject({
            snapshotDate: '2026-12-23',
            rowsComposed: 28,
            rowsWritten: 28,
            rowsPurged: 4
        });
        expect(snapshots.upsertDay).toHaveBeenCalledTimes(1);
        // 35 days before 2026-12-24.
        expect(snapshots.purgeBefore).toHaveBeenCalledWith({ beforeDate: '2026-11-19' });
    });

    it('writes nothing and purges nothing on a dry run', async () => {
        const { service, snapshots } = makeService();
        const result = await service.generateSnapshot({
            now: NOW,
            umami: fakeUmami(),
            db,
            dryRun: true
        });
        expect(result.rowsComposed).toBe(28);
        expect(snapshots.upsertDay).not.toHaveBeenCalled();
        expect(snapshots.purgeBefore).not.toHaveBeenCalled();
    });

    it('writes nothing and purges nothing when the run was aborted before the write', async () => {
        const { service, snapshots } = makeService();
        const controller = new AbortController();
        const umami = fakeUmami({
            // The runner times the run out while the last reads are in flight.
            getPathPageviews: vi.fn(async () => {
                controller.abort();
                return 1;
            }),
            getBreakdown: vi.fn(async ({ dimension }) => {
                controller.abort();
                return dimension === 'referrer' ? [] : [{ key: 'x', value: 1 }];
            })
        });
        const out = await service
            .generateSnapshot({ now: NOW, umami, db, signal: controller.signal })
            .catch((e: unknown) => e);
        expect(out).toBeInstanceOf(PublicStatsSnapshotError);
        expect(snapshots.upsertDay).not.toHaveBeenCalled();
        expect(snapshots.purgeBefore).not.toHaveBeenCalled();
    });

    it('writes normally when the signal is present but not aborted', async () => {
        const { service, snapshots } = makeService();
        await service.generateSnapshot({
            now: NOW,
            umami: fakeUmami(),
            db,
            signal: new AbortController().signal
        });
        expect(snapshots.upsertDay).toHaveBeenCalledTimes(1);
    });

    it('writes nothing and purges nothing when Umami fails (AC-2)', async () => {
        const { service, snapshots } = makeService();
        const umami = fakeUmami({
            getStats: vi.fn(async () => {
                throw Object.assign(new Error('down'), { kind: 'network' });
            })
        });
        // Fast retries: the service uses the real sleep, so keep the failing read cheap.
        vi.useFakeTimers();
        const pending = service.generateSnapshot({ now: NOW, umami, db }).catch((e: unknown) => e);
        await vi.runAllTimersAsync();
        vi.useRealTimers();
        expect(await pending).toBeInstanceOf(PublicStatsSnapshotError);
        expect(snapshots.upsertDay).not.toHaveBeenCalled();
        expect(snapshots.purgeBefore).not.toHaveBeenCalled();
    });

    it('answers the empty state with no snapshot and publishes nothing with no config (AC-9, AC-11)', async () => {
        const { service } = makeService();
        expect(await service.getPublicView({ range: 'last30d' })).toEqual({
            snapshotDate: null,
            scopes: {}
        });
    });

    it('treats an invalid stored config as nothing visible', async () => {
        const { service, settingsModel } = makeService();
        settingsModel.findByKey.mockResolvedValueOnce({ value: { nope: true } } as never);
        const config = await service.getConfig();
        expect(config.metrics).toEqual({});
    });

    it('refuses the admin reads without ANALYTICS_TRACKING_MODE_MANAGE, even with the recorder permission', async () => {
        const { service } = makeService();
        const actor = {
            id: '11111111-1111-4111-8111-111111111111',
            role: RoleEnum.ADMIN,
            roles: [RoleEnum.ADMIN],
            permissions: [PermissionEnum.ANALYTICS_SESSION_RECORDING_MANAGE]
        };
        const result = await service.getLatest({ actor, range: 'last7d' });
        expect(result.error?.code).toBe('FORBIDDEN');
        const allowed = await service.getLatest({
            actor: { ...actor, permissions: [PermissionEnum.ANALYTICS_TRACKING_MODE_MANAGE] },
            range: 'last7d'
        });
        expect(allowed.data).toEqual({ snapshotDate: null, scopes: {} });
    });
});
