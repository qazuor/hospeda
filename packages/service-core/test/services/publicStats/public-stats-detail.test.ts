/**
 * HOS-3217 F2 (T-17): the live detailed mode. Exact values, extra breakdowns,
 * the degraded vertical, Umami failure, and the live service's cache,
 * de-duplication, concurrency bound and future-date refusal.
 */
import { describe, expect, it, vi } from 'vitest';
import {
    composePublicStatsDetail,
    type PublicStatsDetailDbMetrics,
    type PublicStatsDetailDbPort,
    PublicStatsDetailUnavailableError,
    pickDetailUnit
} from '../../../src/services/publicStats/public-stats-detail.js';
import {
    PUBLIC_STATS_LIVE_CACHE_TTL_MS,
    PUBLIC_STATS_LIVE_MAX_CONCURRENT,
    PUBLIC_STATS_LIVE_MAX_QUEUE,
    PublicStatsLiveService
} from '../../../src/services/publicStats/public-stats-live.service.js';
import type { PublicStatsUmamiPort } from '../../../src/services/publicStats/public-stats-ports.js';

const NOW = new Date('2026-12-24T15:00:00.000Z'); // 12:00 in Buenos Aires, today 2026-12-24
const logger = { warn: vi.fn(), error: vi.fn() };
const window = { from: '2026-12-01', to: '2026-12-10' };

const dbMetrics = (): PublicStatsDetailDbMetrics => ({
    publishedListings: 12,
    publishedListingsByType: [{ key: 'HOUSE', value: 12 }],
    inquiries: { value: 3, points: [{ t: '2026-12-02', value: 3 }] },
    contactClicks: {
        rows: [
            { key: 'MAP_CLICK', value: 4 },
            { key: 'WHATSAPP_CLICK', value: 1 }
        ],
        granularity: 'day'
    },
    publishedReviews: 2,
    topDestinations: { rows: [{ key: 'Colón', value: 1 }], granularity: 'day' },
    topCategories: { rows: [{ key: 'HOUSE', value: 7 }], granularity: 'day' }
});

const fakeDb = (): PublicStatsDetailDbPort => ({ readDetail: vi.fn(async () => dbMetrics()) });

function fakeUmami(over: Partial<PublicStatsUmamiPort> = {}): PublicStatsUmamiPort {
    return {
        getStats: vi.fn(async ({ pathSegment }) =>
            pathSegment?.startsWith('__probe_')
                ? { visitors: 0, pageviews: 0, visits: 0 }
                : { visitors: 2347, pageviews: 9001, visits: 100, bounces: 37 }
        ),
        getSeries: vi.fn(async () => ({
            visitors: [{ t: '2026-12-01', value: 5 }],
            pageviews: [{ t: '2026-12-01', value: 9 }]
        })),
        getBreakdown: vi.fn(async ({ dimension }) => {
            if (dimension === 'country') return [{ key: 'AR', value: 1 }];
            if (dimension === 'path') return [{ key: '/es/alojamientos/', value: 11 }];
            if (dimension === 'browser') return [{ key: 'chrome', value: 6 }];
            if (dimension === 'os') return [{ key: 'Android', value: 5 }];
            if (dimension === 'city') return [{ key: 'Colón', value: 2 }];
            if (dimension === 'region') return [{ key: 'AR-E', value: 3 }];
            if (dimension === 'referrer') return [{ key: 'google.com', value: 20 }];
            return [{ key: 'mobile', value: 99 }];
        }),
        getPathPageviews: vi.fn(async () => 321),
        ...over
    };
}

const compose = (over: Partial<Parameters<typeof composePublicStatsDetail>[0]> = {}) =>
    composePublicStatsDetail({
        scope: 'all',
        window,
        now: NOW,
        umami: fakeUmami(),
        db: fakeDb(),
        trackingModeHistory: [],
        logger,
        probeSegment: '__probe_test__',
        ...over
    });

describe('pickDetailUnit', () => {
    it('is hour for a day, day up to 120 days, month beyond', () => {
        expect(pickDetailUnit({ from: '2026-12-01', to: '2026-12-01' })).toBe('hour');
        expect(pickDetailUnit({ from: '2026-12-01', to: '2026-12-02' })).toBe('day');
        expect(pickDetailUnit({ from: '2026-01-01', to: '2026-04-30' })).toBe('day'); // 120 days
        expect(pickDetailUnit({ from: '2026-01-01', to: '2026-05-01' })).toBe('month'); // 121 days
    });
});

describe('composePublicStatsDetail', () => {
    it('keeps every value exact: no rounding, no minimum, one-visit rows stay', async () => {
        const out = await compose();
        expect(out.metrics.visitors?.value).toBe(2347);
        expect(out.metrics.pageviews?.value).toBe(9001);
        expect(out.metrics.countries?.rows).toEqual([{ key: 'AR', value: 1, sharePct: 100 }]);
        const text = JSON.stringify(out);
        expect(text).not.toContain('approximate');
        expect(out.degraded).toBe(false);
        expect(out.unit).toBe('day');
    });

    it('adds the detail-only breakdowns and the bounce rate', async () => {
        const { metrics } = await compose();
        expect(metrics.pages?.rows?.[0]?.key).toBe('/es/alojamientos/');
        expect(metrics.browsers?.rows?.[0]?.key).toBe('chrome');
        expect(metrics.operatingSystems?.rows?.[0]?.key).toBe('Android');
        expect(metrics.cities?.rows?.[0]?.key).toBe('Colón');
        expect(metrics.visits?.value).toBe(100);
        expect(metrics.bounceRate?.value).toBe(37);
        expect(metrics.publishedListingsByType?.rows?.[0]?.key).toBe('HOUSE');
        expect(metrics.contactClicks?.rows?.map((r) => r.key)).toEqual([
            'MAP_CLICK',
            'WHATSAPP_CLICK'
        ]);
        expect(metrics.contactClicks?.value).toBe(5);
        expect(metrics.regions?.rows?.[0]?.key).toBe('AR-E');
    });

    it('omits the bounce rate when Umami does not report bounces', async () => {
        const umami = fakeUmami({
            getStats: vi.fn(async () => ({ visitors: 1, pageviews: 2, visits: 5 }))
        });
        expect((await compose({ umami })).metrics.bounceRate).toBeUndefined();
    });

    it('asks Umami for the exact free window, in market time, once per dimension', async () => {
        const umami = fakeUmami();
        await compose({ umami });
        expect(umami.getStats).toHaveBeenCalledWith({ window });
        const dims = vi.mocked(umami.getBreakdown).mock.calls.map(([c]) => c.dimension);
        expect(new Set(dims)).toEqual(
            new Set(['country', 'region', 'device', 'referrer', 'path', 'browser', 'os', 'city'])
        );
    });

    it('omits topDestinations for a vertical and narrows Umami with its path segment', async () => {
        const umami = fakeUmami();
        const out = await compose({ scope: 'venue', umami });
        expect(out.metrics.topDestinations).toBeUndefined();
        expect(umami.getStats).toHaveBeenCalledWith({ window, pathSegment: 'comer-y-salir' });
    });

    it('degrades a vertical to pageviews only when the path filter is ignored', async () => {
        const umami = fakeUmami({
            getStats: vi.fn(async () => ({ visitors: 100, pageviews: 1000, visits: 50 }))
        });
        const out = await compose({ scope: 'accommodation', umami });
        expect(out.degraded).toBe(true);
        expect(out.metrics.visitors).toBeUndefined();
        expect(out.metrics.pageviews).toEqual({ value: 321 });
        expect(out.metrics.countries).toBeUndefined();
        // The DB side still answers.
        expect(out.metrics.publishedListings?.value).toBe(12);
    });

    it('degrades when Umami rejects the path filter with a 4xx', async () => {
        const umami = fakeUmami({
            getStats: vi.fn(async ({ pathSegment }) => {
                if (pathSegment)
                    throw Object.assign(new Error('bad'), { kind: 'http', status: 400 });
                return { visitors: 1, pageviews: 2, visits: 1 };
            })
        });
        expect((await compose({ scope: 'experience', umami })).degraded).toBe(true);
    });

    it('raises an unavailable error, with no upstream detail, when Umami fails', async () => {
        const umami = fakeUmami({
            getStats: vi.fn(async () => {
                throw new Error('secret upstream text');
            })
        });
        const failure = await compose({ umami }).catch((e: unknown) => e);
        expect(failure).toBeInstanceOf(PublicStatsDetailUnavailableError);
        expect((failure as Error).message).not.toContain('secret');
    });

    it('carries the tracking mode history for the jump marker', async () => {
        const history = [{ mode: 'consent' as const, since: null }];
        expect((await compose({ trackingModeHistory: history })).trackingModeHistory).toEqual(
            history
        );
    });
});

function makeLive(over: { umami?: PublicStatsUmamiPort | null; now?: () => Date } = {}) {
    let now = NOW;
    const umami = over.umami === undefined ? fakeUmami() : over.umami;
    const service = new PublicStatsLiveService({
        umami,
        db: fakeDb(),
        snapshots: { findLatestRow: vi.fn(async () => undefined) },
        settings: {
            getTrackingModeState: vi.fn(async () => ({ mode: 'consent' as const, since: null }))
        },
        logger,
        clock: over.now ?? (() => now)
    });
    return {
        service,
        umami,
        advance: (ms: number) => {
            now = new Date(now.getTime() + ms);
        }
    };
}

describe('PublicStatsLiveService', () => {
    it('refuses a range that ends in the future (400-class) before touching Umami', async () => {
        const { service, umami } = makeLive();
        await expect(
            service.getDetail({ scope: 'all', from: '2026-12-20', to: '2026-12-25' })
        ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
        expect(umami?.getStats).not.toHaveBeenCalled();
    });

    it('accepts a range ending today (market time)', async () => {
        const { service } = makeLive();
        const out = await service.getDetail({ scope: 'all', from: '2026-12-20', to: '2026-12-24' });
        expect(out.to).toBe('2026-12-24');
    });

    it('answers 503 when Umami is not configured', async () => {
        const { service } = makeLive({ umami: null });
        await expect(service.getDetail({ scope: 'all', ...window })).rejects.toMatchObject({
            code: 'SERVICE_UNAVAILABLE'
        });
    });

    it('maps a Umami failure to SERVICE_UNAVAILABLE without detail, and does not cache it', async () => {
        const getStats = vi
            .fn()
            .mockRejectedValueOnce(new Error('upstream exploded at 10.0.0.5'))
            .mockResolvedValue({ visitors: 1, pageviews: 1, visits: 1 });
        const { service } = makeLive({ umami: fakeUmami({ getStats }) });
        const failure = await service
            .getDetail({ scope: 'all', ...window })
            .catch((e: unknown) => e);
        expect(failure).toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
        expect(JSON.stringify(failure)).not.toContain('10.0.0.5');
        expect((failure as Error).message).not.toContain('10.0.0.5');
        const retry = await service.getDetail({ scope: 'all', ...window });
        expect(retry.metrics.visitors?.value).toBe(1);
    });

    it('caches a (scope, from, to) answer for 60 s and never mixes scopes or windows', async () => {
        const { service, umami, advance } = makeLive();
        const call = (over: Partial<{ scope: 'all' | 'venue'; to: string }> = {}) =>
            service.getDetail({ scope: 'all', ...window, ...over });
        await call();
        const afterFirst = vi.mocked(umami?.getStats as never as () => void).mock.calls.length;
        await call();
        expect(vi.mocked(umami?.getStats as never as () => void).mock.calls.length).toBe(
            afterFirst
        );
        await call({ scope: 'venue' });
        await call({ to: '2026-12-11' });
        expect(vi.mocked(umami?.getStats as never as () => void).mock.calls.length).toBeGreaterThan(
            afterFirst
        );
        const before = vi.mocked(umami?.getStats as never as () => void).mock.calls.length;
        advance(PUBLIC_STATS_LIVE_CACHE_TTL_MS + 1);
        await call();
        expect(vi.mocked(umami?.getStats as never as () => void).mock.calls.length).toBeGreaterThan(
            before
        );
    });

    it('shares one computation between identical concurrent queries', async () => {
        const { service, umami } = makeLive();
        const [a, b] = await Promise.all([
            service.getDetail({ scope: 'all', ...window }),
            service.getDetail({ scope: 'all', ...window })
        ]);
        expect(a).toBe(b);
        // One main stats read (the probe only runs for verticals).
        expect(vi.mocked(umami?.getStats as never as () => void).mock.calls.length).toBe(1);
    });

    it('never computes more than the allowed number of queries at once', async () => {
        let live = 0;
        let peak = 0;
        const umami = fakeUmami({
            getStats: vi.fn(async () => {
                live += 1;
                peak = Math.max(peak, live);
                await new Promise((r) => setTimeout(r, 15));
                live -= 1;
                return { visitors: 1, pageviews: 1, visits: 1 };
            })
        });
        const { service } = makeLive({ umami });
        await Promise.all(
            ['01', '02', '03', '04', '05', '06'].map((d) =>
                service.getDetail({ scope: 'all', from: `2026-12-${d}`, to: '2026-12-10' })
            )
        );
        expect(peak).toBeLessThanOrEqual(PUBLIC_STATS_LIVE_MAX_CONCURRENT);
        expect(peak).toBeGreaterThan(0);
    });

    it('refuses with 503 once too many computations are already waiting', async () => {
        let release: () => void = () => undefined;
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        const umami = fakeUmami({
            getStats: vi.fn(async () => {
                await gate;
                return { visitors: 1, pageviews: 1, visits: 1 };
            })
        });
        const { service } = makeLive({ umami });
        // Distinct windows so nothing is shared: 2 running + QUEUE waiting + 1 over.
        const total = PUBLIC_STATS_LIVE_MAX_CONCURRENT + PUBLIC_STATS_LIVE_MAX_QUEUE + 1;
        const days = Array.from({ length: total }, (_, i) => String(i + 1).padStart(2, '0'));
        const calls = days.map((d) =>
            service.getDetail({ scope: 'all', from: `2026-11-${d}`, to: '2026-12-10' }).then(
                () => 'ok' as const,
                (error: { code?: string }) => error.code
            )
        );
        await new Promise((r) => setTimeout(r, 20));
        release();
        const outcomes = await Promise.all(calls);

        expect(outcomes.filter((o) => o === 'SERVICE_UNAVAILABLE')).toHaveLength(1);
        expect(outcomes.filter((o) => o === 'ok')).toHaveLength(total - 1);
    });

    it('logs "Umami not configured" once, not on every query', async () => {
        logger.error.mockClear();
        const { service } = makeLive({ umami: null });
        for (let i = 0; i < 3; i++) {
            await expect(service.getDetail({ scope: 'all', ...window })).rejects.toMatchObject({
                code: 'SERVICE_UNAVAILABLE'
            });
        }
        expect(logger.error).toHaveBeenCalledTimes(1);
    });
});
