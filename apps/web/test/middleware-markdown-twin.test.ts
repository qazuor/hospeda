/**
 * @file middleware-markdown-twin.test.ts
 * @description HOS-962 security review: a `.md` path is never a middleware
 * bypass.
 *
 * The first cut added `md` to `isStaticAssetRoute`'s extension list, which made
 * the WHOLE middleware skip any path ending in `.md` (account and auth paths
 * included): no session handling, no locale guard, no noindex host header, no
 * 404 cache rule. The twins now run the full pipeline and skip only the
 * trailing-slash redirect, through an exact matcher. These tests drive the REAL
 * `onRequest` to prove it from the wire.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const { parseSessionUserMock } = vi.hoisted(() => ({
    parseSessionUserMock: vi.fn().mockResolvedValue(null)
}));

vi.mock('../src/lib/middleware-helpers', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../src/lib/middleware-helpers')>();
    return { ...actual, parseSessionUser: parseSessionUserMock };
});

// `NOINDEX_HOSTS` is read once at module load, so the host must be declared
// before the middleware is imported.
vi.mock('../src/lib/env', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../src/lib/env')>();
    return { ...actual, getNoindexHosts: () => 'staging.hospeda.test' };
});

import { onRequest } from '../src/middleware';

const TWIN_CACHE_CONTROL = 'public, s-maxage=3600, stale-while-revalidate=3600';

function createContext({
    pathname,
    host = 'hospeda.test',
    cookieHeader = null
}: {
    readonly pathname: string;
    readonly host?: string;
    readonly cookieHeader?: string | null;
}) {
    const locals: Record<string, unknown> = {};
    return {
        url: new URL(`https://${host}${pathname}`),
        locals,
        params: {},
        isPrerendered: false,
        request: {
            method: 'GET',
            headers: new Headers(cookieHeader ? { cookie: cookieHeader } : {})
        },
        redirect: vi.fn(
            (url: string, status = 302) =>
                new Response(null, { status, headers: { location: url } })
        ),
        rewrite: vi.fn(async () => new Response('<html>404</html>', { status: 404 })),
        cookies: { get: vi.fn() }
    };
}

/** What a `[slug].md.ts` endpoint answers on success. */
function twinResponse(): Response {
    return new Response('# Casa del Río\n', {
        status: 200,
        headers: {
            'Content-Type': 'text/markdown; charset=utf-8',
            'Cache-Control': TWIN_CACHE_CONTROL,
            'Cache-Tag': 'test:all,test:accommodation-casa-del-rio'
        }
    });
}

beforeEach(() => {
    parseSessionUserMock.mockClear();
});

describe('middleware and .md paths (HOS-962)', () => {
    it('does NOT bypass a non-twin .md path: /es/mi-cuenta/x.md gets the trailing-slash redirect', async () => {
        // Arrange
        const context = createContext({ pathname: '/es/mi-cuenta/x.md' });
        const next = vi.fn().mockResolvedValue(new Response('secret'));

        // Act
        const response = await onRequest(context as never, next);

        // Assert: the pipeline ran (Step 3), and the handler was never reached.
        expect(response?.status).toBe(301);
        expect(response?.headers.get('location')).toBe('/es/mi-cuenta/x.md/');
        expect(next).not.toHaveBeenCalled();
    });

    it('serves a real twin without the trailing-slash redirect, through the full pipeline', async () => {
        const context = createContext({ pathname: '/es/alojamientos/casa-del-rio.md' });
        const next = vi.fn().mockResolvedValue(twinResponse());

        const response = await onRequest(context as never, next);

        expect(next).toHaveBeenCalledTimes(1);
        expect(response?.status).toBe(200);
        // The locale guard ran (a bypass never sets it).
        expect(context.locals.locale).toBe('es');
        expect(context.locals.user).toBeNull();
        // The endpoint's own cache decision reaches the wire untouched.
        expect(response?.headers.get('Cache-Control')).toBe(TWIN_CACHE_CONTROL);
        expect(response?.headers.get('Cache-Tag')).toBe('test:all,test:accommodation-casa-del-rio');
        expect(response?.headers.get('X-Robots-Tag')).toBeNull();
    });

    it('applies the noindex-host header to a twin served on a staging host', async () => {
        const context = createContext({
            pathname: '/es/alojamientos/casa-del-rio.md',
            host: 'staging.hospeda.test'
        });
        const next = vi.fn().mockResolvedValue(twinResponse());

        const response = await onRequest(context as never, next);

        expect(response?.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
    });

    it('applies the 404 no-store rule to a twin whose entity does not exist', async () => {
        const context = createContext({ pathname: '/es/alojamientos/no-existe.md' });
        const next = vi.fn().mockResolvedValue(new Response(null, { status: 404 }));

        const response = await onRequest(context as never, next);

        expect(response?.status).toBe(404);
        expect(response?.headers.get('Cache-Control')).toBe('no-store');
    });
});
