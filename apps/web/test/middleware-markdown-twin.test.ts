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

const { parseSessionUserMock, getByPathMock } = vi.hoisted(() => ({
    parseSessionUserMock: vi.fn().mockResolvedValue(null),
    getByPathMock: vi.fn()
}));

// Only the hierarchical destination lookup is replaced; the module's other
// exports stay real.
vi.mock('../src/lib/api/endpoints', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../src/lib/api/endpoints')>();
    return {
        ...actual,
        destinationsApi: { ...actual.destinationsApi, getByPath: getByPathMock }
    };
});

vi.mock('../src/lib/middleware-helpers', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../src/lib/middleware-helpers')>();
    return { ...actual, parseSessionUser: parseSessionUserMock };
});

// `NOINDEX_HOSTS` is read once at module load, so the host must be declared
// before the middleware is imported.
vi.mock('../src/lib/env', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../src/lib/env')>();
    return {
        ...actual,
        getNoindexHosts: () => 'staging.hospeda.test',
        getSiteUrl: () => 'https://hospeda.test'
    };
});

import { onRequest } from '../src/middleware';

const TWIN_CACHE_CONTROL = 'public, s-maxage=3600, stale-while-revalidate=3600';

function createContext({
    pathname,
    host = 'hospeda.test',
    cookieHeader = null,
    accept = null
}: {
    readonly pathname: string;
    readonly host?: string;
    readonly cookieHeader?: string | null;
    readonly accept?: string | null;
}) {
    const locals: Record<string, unknown> = {};
    return {
        url: new URL(`https://${host}${pathname}`),
        locals,
        params: {},
        isPrerendered: false,
        request: {
            method: 'GET',
            headers: new Headers({
                ...(cookieHeader ? { cookie: cookieHeader } : {}),
                ...(accept ? { accept } : {})
            })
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
    getByPathMock.mockReset();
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

    it('sends an agent on a hierarchical destination URL to its twin, resolved with getByPath', async () => {
        // Arrange
        getByPathMock.mockResolvedValue({ ok: true, data: { id: 'd1', slug: 'colon' } });
        const context = createContext({
            pathname: '/es/destinos/entre-rios/colon/',
            accept: 'text/markdown'
        });
        const next = vi.fn();

        // Act
        const response = await onRequest(context as never, next);

        // Assert
        expect(getByPathMock).toHaveBeenCalledWith({ path: '/entre-rios/colon' });
        expect(response?.status).toBe(303);
        expect(response?.headers.get('Location')).toBe('/es/destinos/colon.md');
        expect(response?.headers.get('Cache-Control')).toBe('private, no-store');
        expect(next).not.toHaveBeenCalled();
    });

    it('serves the hierarchical HTML to a browser with Vary: Accept and its cache untouched', async () => {
        const context = createContext({
            pathname: '/es/destinos/entre-rios/colon/',
            accept: 'text/html,application/xhtml+xml,*/*;q=0.8'
        });
        const next = vi.fn().mockResolvedValue(
            new Response('<html></html>', {
                status: 200,
                headers: { 'Content-Type': 'text/html', 'Cache-Control': TWIN_CACHE_CONTROL }
            })
        );

        const response = await onRequest(context as never, next);

        expect(getByPathMock).not.toHaveBeenCalled();
        expect(response?.status).toBe(200);
        expect(response?.headers.get('Vary')).toContain('Accept');
        expect(response?.headers.get('Cache-Control')).toBe(TWIN_CACHE_CONTROL);
    });
});

const BROWSER_ACCEPT = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8';
const HOME_CACHE_CONTROL = 'public, s-maxage=3600, stale-while-revalidate=3600';

function htmlResponse({ status = 200 }: { readonly status?: number } = {}): Response {
    return new Response('<html><h1>Hospeda</h1></html>', {
        status,
        headers: { 'Content-Type': 'text/html', 'Cache-Control': HOME_CACHE_CONTROL }
    });
}

describe('middleware: the locale home negotiates Markdown (HOS-3146)', () => {
    it.each([
        'es',
        'en',
        'pt'
    ])('sends an agent on /%s/ to /%s/index.md with a 303', async (lang) => {
        // Arrange
        const context = createContext({ pathname: `/${lang}/`, accept: 'text/markdown' });
        const next = vi.fn();

        // Act
        const response = await onRequest(context as never, next);

        // Assert
        expect(response?.status).toBe(303);
        expect(response?.headers.get('Location')).toBe(`/${lang}/index.md`);
        expect(response?.headers.get('Vary')).toBe('Accept');
        expect(response?.headers.get('Cache-Control')).toBe('private, no-store');
        expect(next).not.toHaveBeenCalled();
    });

    it('serves the home HTML to a browser unchanged, plus Vary: Accept', async () => {
        const context = createContext({ pathname: '/es/', accept: BROWSER_ACCEPT });
        const next = vi.fn().mockResolvedValue(htmlResponse());

        const response = await onRequest(context as never, next);

        expect(next).toHaveBeenCalledTimes(1);
        expect(response?.status).toBe(200);
        expect(response?.headers.get('Content-Type')).toBe('text/html');
        expect(await response?.text()).toBe('<html><h1>Hospeda</h1></html>');
        expect(response?.headers.get('Cache-Control')).toBe(HOME_CACHE_CONTROL);
        expect(response?.headers.get('Vary')).toContain('Accept');
    });

    it('serves /es/index.md without the trailing-slash redirect', async () => {
        const context = createContext({ pathname: '/es/index.md', accept: 'text/markdown' });
        const next = vi.fn().mockResolvedValue(
            new Response('# Hospeda\n', {
                status: 200,
                headers: {
                    'Content-Type': 'text/markdown; charset=utf-8',
                    Vary: 'Accept',
                    'Cache-Control': 'public, s-maxage=86400, stale-while-revalidate=3600',
                    'Cache-Tag': 'test:all,test:site-config'
                }
            })
        );

        const response = await onRequest(context as never, next);

        expect(next).toHaveBeenCalledTimes(1);
        expect(response?.status).toBe(200);
        expect(response?.headers.get('Content-Type')).toBe('text/markdown; charset=utf-8');
        expect(response?.headers.get('Vary')).toBe('Accept');
        expect(response?.headers.get('Cache-Tag')).toBe('test:all,test:site-config');
    });

    it('sends an agent on / to the locale home first (then the 303 above)', async () => {
        const context = createContext({ pathname: '/', accept: 'text/markdown' });

        const response = await onRequest(context as never, vi.fn());

        // 302, not 301: the language of `/` depends on the visitor (HOS-3226).
        expect(response?.status).toBe(302);
        expect(response?.headers.get('location')).toBe('/es/');
    });
});

describe('middleware: Markdown 404 for agents (HOS-3146)', () => {
    it('answers an unknown path with a Markdown 404 instead of the HTML rewrite', async () => {
        // Arrange
        const context = createContext({ pathname: '/en/no-such-page/', accept: 'text/markdown' });
        const next = vi.fn().mockResolvedValue(new Response(null, { status: 404 }));

        // Act
        const response = await onRequest(context as never, next);

        // Assert
        expect(context.rewrite).not.toHaveBeenCalled();
        expect(response?.status).toBe(404);
        expect(response?.headers.get('Content-Type')).toBe('text/markdown; charset=utf-8');
        expect(response?.headers.get('Cache-Control')).toBe('no-store');
        expect(response?.headers.get('Vary')).toBe('Accept');
        expect(response?.headers.get('Content-Security-Policy')).toBeNull();
        const body = (await response?.text()) ?? '';
        expect(body.length).toBeGreaterThanOrEqual(20);
        expect(body).toContain('(https://hospeda.test/llms.txt)');
        expect(body).toContain('(https://hospeda.test/sitemap-index.xml)');
        expect(body).toContain('(https://hospeda.test/en/)');
    });

    it("replaces Astro's already-rendered HTML 404 (a path that matches no route)", async () => {
        const context = createContext({ pathname: '/es/nada/', accept: 'text/markdown' });
        const next = vi.fn().mockResolvedValue(htmlResponse({ status: 404 }));

        const response = await onRequest(context as never, next);

        expect(response?.status).toBe(404);
        expect(response?.headers.get('Content-Type')).toBe('text/markdown; charset=utf-8');
        expect(await response?.text()).toContain('/llms.txt');
    });

    it('keeps the HTML 404 for a browser', async () => {
        const context = createContext({ pathname: '/es/nada/', accept: BROWSER_ACCEPT });
        const next = vi.fn().mockResolvedValue(new Response(null, { status: 404 }));

        const response = await onRequest(context as never, next);

        expect(context.rewrite).toHaveBeenCalledWith('/404');
        expect(response?.status).toBe(404);
        expect(await response?.text()).toBe('<html>404</html>');
        expect(response?.headers.get('Cache-Control')).toBe('no-store');
        expect(response?.headers.get('Vary')).toBeNull();
    });

    it('keeps the HTML 404 without any Accept header', async () => {
        const context = createContext({ pathname: '/es/nada/' });
        const next = vi.fn().mockResolvedValue(new Response(null, { status: 404 }));

        const response = await onRequest(context as never, next);

        expect(context.rewrite).toHaveBeenCalledWith('/404');
        expect(await response?.text()).toBe('<html>404</html>');
    });
});

describe('middleware: English page aliases (HOS-3146)', () => {
    it.each([
        ['/about', '/es/nosotros/'],
        ['/contact', '/es/contacto/'],
        ['/privacy', '/es/legal/privacidad/'],
        ['/about/', '/es/nosotros/'],
        ['/en/about/', '/en/nosotros/'],
        ['/pt/contact/', '/pt/contacto/'],
        ['/es/privacy', '/es/legal/privacidad/']
    ])('301s %s to %s in one hop', async (pathname, location) => {
        const context = createContext({ pathname });
        const next = vi.fn();

        const response = await onRequest(context as never, next);

        expect(response?.status).toBe(301);
        expect(response?.headers.get('location')).toBe(location);
        expect(next).not.toHaveBeenCalled();
    });
});
