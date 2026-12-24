/**
 * @file umami-site-stats-client.test.ts
 * @description Unit tests of the site-wide Umami adapter of the public sales stats
 * (HOS-3217 T-6). Fetch is injected; nothing touches the network.
 */

import { describe, expect, it, vi } from 'vitest';
import { UmamiStatsError } from '../../src/lib/umami-http';
import { createUmamiSiteStatsClient } from '../../src/lib/umami-site-stats-client';

const KEY = 'umami_secretkey_123';
const json = (body: unknown, status = 200): Response =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const WINDOW = { from: '2026-12-01', to: '2026-12-07' };

function makeClient(handler: (url: URL, init?: RequestInit) => Response | Promise<Response>) {
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) =>
        handler(new URL(String(url)), init)
    );
    const client = createUmamiSiteStatsClient({
        baseUrl: 'https://umami.test/',
        websiteId: 'site-1',
        apiKey: KEY,
        fetchImpl: fetchImpl as unknown as typeof fetch
    });
    return { client, fetchImpl };
}

describe('createUmamiSiteStatsClient', () => {
    it('reads site-wide stats with market-time bounds and no path filter', async () => {
        const { client, fetchImpl } = makeClient(() =>
            json({ pageviews: 50, visitors: 20, visits: 30 })
        );
        const stats = await client.getStats({ window: WINDOW });
        expect(stats).toEqual({ pageviews: 50, visitors: 20, visits: 30, bounces: null });
        const url = new URL(String(fetchImpl.mock.calls[0]?.[0]));
        expect(url.pathname).toBe('/api/websites/site-1/stats');
        expect(url.searchParams.get('startAt')).toBe(
            String(Date.parse('2026-12-01T03:00:00.000Z'))
        );
        expect(url.searchParams.get('endAt')).toBe(String(Date.parse('2026-12-08T02:59:59.999Z')));
        expect(url.searchParams.get('timezone')).toBe('America/Argentina/Buenos_Aires');
        expect(url.searchParams.has('path')).toBe(false);
    });

    it('reports the bounces when Umami gives them and reads the detail-only dimensions', async () => {
        const { client, fetchImpl } = makeClient(() =>
            json({ pageviews: 50, visitors: 20, visits: 30, bounces: 12 })
        );
        expect((await client.getStats({ window: WINDOW })).bounces).toBe(12);
        for (const dimension of ['path', 'browser', 'os', 'city'] as const) {
            await client.getBreakdown({ window: WINDOW, dimension }).catch(() => undefined);
        }
        const types = fetchImpl.mock.calls
            .slice(1)
            .map(([u]) => new URL(String(u)).searchParams.get('type'));
        expect(types).toEqual(['path', 'browser', 'os', 'city']);
    });

    it('narrows a vertical with the "contains" path filter and reports a missing visits as null', async () => {
        const { client, fetchImpl } = makeClient(() => json({ pageviews: 5, visitors: 2 }));
        const stats = await client.getStats({ window: WINDOW, pathSegment: 'alojamientos' });
        expect(stats.visits).toBeNull();
        const url = new URL(String(fetchImpl.mock.calls[0]?.[0]));
        expect(url.searchParams.get('path')).toBe('c./alojamientos/');
    });

    it('only ever issues GET requests and never leaks the key into an error', async () => {
        const { client, fetchImpl } = makeClient(() => json({ error: 'nope' }, 400));
        const failure = await client
            .getStats({ window: WINDOW, pathSegment: 'alojamientos' })
            .catch((e: unknown) => e);
        expect(failure).toBeInstanceOf(UmamiStatsError);
        expect((failure as UmamiStatsError).status).toBe(400);
        expect(String((failure as Error).message)).not.toContain(KEY);
        for (const call of fetchImpl.mock.calls) {
            expect(call[1]?.method).toBe('GET');
        }
    });

    it('treats a shape mismatch as a schema error (a rejected filter)', async () => {
        const { client } = makeClient(() => json({ unexpected: true }));
        const failure = await client.getStats({ window: WINDOW }).catch((e: unknown) => e);
        expect((failure as UmamiStatsError).kind).toBe('schema');
    });

    it('normalizes series buckets per unit and maps sessions to visitors', async () => {
        const { client } = makeClient((url) => {
            const unit = url.searchParams.get('unit');
            const x =
                unit === 'hour'
                    ? '2026-12-01 13:00:00'
                    : unit === 'month'
                      ? '2026-12-01 00:00:00'
                      : '2026-12-01 00:00:00';
            return json({ pageviews: [{ x, y: 4 }], sessions: [{ x, y: 2 }] });
        });
        const hourly = await client.getSeries({ window: WINDOW, unit: 'hour' });
        expect(hourly.pageviews).toEqual([{ t: '2026-12-01T13', value: 4 }]);
        expect(hourly.visitors).toEqual([{ t: '2026-12-01T13', value: 2 }]);
        const daily = await client.getSeries({ window: WINDOW, unit: 'day' });
        expect(daily.visitors[0]?.t).toBe('2026-12-01');
        const monthly = await client.getSeries({ window: WINDOW, unit: 'month' });
        expect(monthly.visitors[0]?.t).toBe('2026-12');
    });

    it('drops null and blank breakdown labels', async () => {
        const { client } = makeClient(() =>
            json([
                { x: 'AR', y: 10 },
                { x: null, y: 3 },
                { x: '  ', y: 2 }
            ])
        );
        const rows = await client.getBreakdown({ window: WINDOW, dimension: 'country' });
        expect(rows).toEqual([{ key: 'AR', value: 10 }]);
    });

    it('sums the pageviews of the paths under /<lang>/<segment>/ across pages, ignoring look-alikes', async () => {
        const page = (n: number) =>
            Array.from({ length: 500 }, (_, i) => ({
                x: n === 0 && i === 0 ? '/es/alojamientos/casa' : `/es/otra/${n}-${i}`,
                y: 1
            }));
        const { client, fetchImpl } = makeClient((url) => {
            const offset = Number(url.searchParams.get('offset'));
            if (offset === 0) return json(page(0));
            return json([
                { x: '/en/alojamientos/', y: 7 },
                { x: '/es/presentacion/alojamientos/', y: 100 },
                { x: '/pt/alojamientos/x', y: 3 }
            ]);
        });
        const total = await client.getPathPageviews({
            window: WINDOW,
            pathSegment: 'alojamientos'
        });
        expect(total).toBe(1 + 7 + 3);
        expect(fetchImpl).toHaveBeenCalledTimes(2);
    });
});
