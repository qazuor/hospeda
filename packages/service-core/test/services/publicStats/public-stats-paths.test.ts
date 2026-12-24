/**
 * HOS-3217 F2 (security): the per-page breakdown shown to an external prospect
 * only lists public sections, never a private route, a token or a query.
 */
import { describe, expect, it, vi } from 'vitest';
import { composePublicStatsDetail } from '../../../src/services/publicStats/public-stats-detail.js';
import {
    looksLikeToken,
    sanitizePathRows,
    toPublicStatsPath
} from '../../../src/services/publicStats/public-stats-paths.js';
import type { PublicStatsUmamiPort } from '../../../src/services/publicStats/public-stats-ports.js';

describe('toPublicStatsPath', () => {
    it.each([
        ['/es/', '/es/'],
        ['/en', '/en/'],
        ['/es/alojamientos/casa-de-campo-colon', '/es/alojamientos/casa-de-campo-colon/'],
        ['/pt/comer-y-salir/', '/pt/comer-y-salir/'],
        ['/es/destinos/colon?utm_source=x#top', '/es/destinos/colon/'],
        ['/es/eventos/fiesta-de-la-playa-2026', '/es/eventos/fiesta-de-la-playa-2026/']
    ])('keeps %s as %s', (raw, expected) => {
        expect(toPublicStatsPath({ path: raw })).toBe(expected);
    });

    it.each([
        '/es/mi-cuenta/',
        '/es/mi-cuenta/suscripcion',
        '/es/auth/signin',
        '/es/auth/confirm/abc',
        '/es/guest/thread/hst_x',
        '/es/grupo/invitacion/secret',
        '/es/avisos/baja/',
        '/es/correos/ver',
        '/es/newsletter/confirmar',
        '/es/estadisticas/',
        '/es/presentacion/alojamientos/',
        '/api/v1/users',
        '/es/unknown-section/',
        '/xx/alojamientos/casa',
        'alojamientos/casa',
        ''
    ])('drops the private or unknown path %s', (raw) => {
        expect(toPublicStatsPath({ path: raw })).toBeNull();
    });

    it('drops a path with a token-like, uuid or email segment', () => {
        const uuid = '0b0f3c1e-5d2a-4e8b-9a77-1c2d3e4f5a6b';
        expect(toPublicStatsPath({ path: `/es/alojamientos/${uuid}` })).toBeNull();
        expect(
            toPublicStatsPath({ path: '/es/alojamientos/Ab3dEf9hIj2kLm5nOp8qRs1tUv4wXy' })
        ).toBeNull();
        expect(
            toPublicStatsPath({ path: '/es/alojamientos/hst_Ab3dEf9hIj2kLm5nOp8qRs1tUv4' })
        ).toBeNull();
        expect(toPublicStatsPath({ path: '/es/alojamientos/juan@example.com' })).toBeNull();
        expect(toPublicStatsPath({ path: '/es/alojamientos/juan%40example.com' })).toBeNull();
    });

    it('does not mistake a long hyphenated slug for a token', () => {
        const slug = 'hotel-boutique-con-pileta-climatizada-y-parrilla-en-colon';
        expect(looksLikeToken({ segment: slug })).toBe(false);
        expect(toPublicStatsPath({ path: `/es/alojamientos/${slug}` })).toBe(
            `/es/alojamientos/${slug}/`
        );
    });
});

describe('sanitizePathRows', () => {
    it('merges query variants of the same page and drops what is not public', () => {
        const out = sanitizePathRows({
            rows: [
                { key: '/es/alojamientos/casa?a=1', value: 4 },
                { key: '/es/alojamientos/casa', value: 6 },
                { key: '/es/mi-cuenta/', value: 999 }
            ]
        });
        expect(out).toEqual([{ key: '/es/alojamientos/casa/', value: 10 }]);
    });
});

describe('detail pages metric (security)', () => {
    const emptyDb = {
        readDetail: vi.fn(async () => ({
            publishedListings: 0,
            publishedListingsByType: [],
            inquiries: { value: 0, points: [] },
            contactClicks: { rows: [], granularity: 'day' as const },
            publishedReviews: 0,
            topDestinations: { rows: [], granularity: 'day' as const },
            topCategories: { rows: [], granularity: 'day' as const }
        }))
    };
    const compose = (pathRows: { key: string; value: number }[]) => {
        const getBreakdown = vi.fn(async ({ dimension }: { dimension: string }) =>
            dimension === 'path' ? pathRows : []
        );
        const umami = {
            getStats: vi.fn(async () => ({ visitors: 1, pageviews: 1, visits: 1 })),
            getSeries: vi.fn(async () => ({ visitors: [], pageviews: [] })),
            getBreakdown,
            getPathPageviews: vi.fn(async () => 0)
        } as unknown as PublicStatsUmamiPort;
        return {
            getBreakdown,
            run: () =>
                composePublicStatsDetail({
                    scope: 'all',
                    window: { from: '2026-12-01', to: '2026-12-10' },
                    now: new Date('2026-12-24T15:00:00Z'),
                    umami,
                    db: emptyDb,
                    trackingModeHistory: [],
                    logger: { warn: vi.fn() }
                })
        };
    };

    it('never lets a private, token or query-bearing path reach metrics.pages', async () => {
        const { run } = compose([
            { key: '/es/mi-cuenta/', value: 500 },
            { key: '/es/auth/confirm/Ab3dEf9hIj2kLm5nOp8qRs1tUv4wXy', value: 400 },
            { key: '/es/alojamientos/casa?email=juan@example.com', value: 7 },
            { key: '/es/guest/thread/abc', value: 300 },
            { key: '/es/destinos/colon', value: 5 }
        ]);
        const text = JSON.stringify((await run()).metrics.pages);
        expect(text).not.toContain('mi-cuenta');
        expect(text).not.toContain('auth');
        expect(text).not.toContain('guest');
        expect(text).not.toContain('juan');
        expect(text).not.toContain('?');
        expect(text).toContain('/es/alojamientos/casa/');
        expect(text).toContain('/es/destinos/colon/');
    });

    it('filters before the limit: 60 top private rows do not shrink the public list', async () => {
        const privateRows = Array.from({ length: 60 }, (_, i) => ({
            key: `/es/mi-cuenta/p${i}`,
            value: 1000 - i
        }));
        const publicRows = Array.from({ length: 5 }, (_, i) => ({
            key: `/es/alojamientos/casa-${i}`,
            value: 10 - i
        }));
        const { run, getBreakdown } = compose([...privateRows, ...publicRows]);
        const pages = (await run()).metrics.pages;
        expect(pages?.rows).toHaveLength(5);
        // It also asked Umami for a deep page of rows, not the default cap of 50.
        const pathCall = getBreakdown.mock.calls.find(([c]) => c.dimension === 'path');
        expect((pathCall?.[0] as { limit?: number }).limit).toBe(500);
    });

    it('omits the metric entirely when nothing public remains', async () => {
        const { run } = compose([{ key: '/es/mi-cuenta/', value: 5 }]);
        expect((await run()).metrics.pages).toBeUndefined();
    });
});
