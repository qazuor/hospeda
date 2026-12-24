/**
 * @file middleware.test.ts
 * @description Regression test for the Server Island get-session flood fix.
 *
 * `server:defer` islands are each a SEPARATE browser→server HTTP request,
 * routed by Astro via `/_server-islands/*`. Step 2 of `onRequest` used to
 * call `parseSessionUser()` (which hits `GET /api/auth/get-session`)
 * unconditionally for every such request — and since the mobile menu island
 * was mounted in the global Header on EVERY page, this fired an extra
 * `get-session` call on every single page view site-wide, flooding the
 * API's `auth` rate-limit bucket (50/5min per IP).
 *
 * This test exercises the REAL `onRequest` handler (not just the extracted
 * helper functions already covered by `test/lib/middleware-helpers.test.ts`)
 * to assert the fix at the actual call site: a `/_server-islands/*` request
 * must never trigger `parseSessionUser`.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

// Built via vi.hoisted because vi.mock's factory is hoisted above any
// top-level declaration it would otherwise close over. A plain `const` here
// works only while `../src/middleware` is imported lazily (inside a test), and
// this file imports it statically — see the import below.
const { parseSessionUserMock } = vi.hoisted(() => ({
    parseSessionUserMock: vi.fn().mockResolvedValue({
        id: 'u1',
        name: 'Test User',
        email: 'test@example.com',
        roles: ['USER'],
        image: null,
        mustChangePassword: false
    })
}));

// Mock only `parseSessionUser` from middleware-helpers — every other export
// (isServerIslandRoute, isStaticAssetRoute, buildCspHeader, ...) runs for
// real, exactly as `test/lib/middleware-helpers.test.ts` already exercises
// them safely (pure functions; Sentry.startSpan no-ops without a DSN).
vi.mock('../src/lib/middleware-helpers', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../src/lib/middleware-helpers')>();
    return {
        ...actual,
        parseSessionUser: parseSessionUserMock
    };
});

import {
    ACCOMMODATION_TYPE_LEGACY_ENGLISH_SLUGS,
    EVENT_CATEGORY_LEGACY_ENGLISH_SLUGS,
    POST_CATEGORY_LEGACY_ENGLISH_SLUGS
} from '../src/lib/facet-slugs';
import { RETIRED_VENUE_URL_PREFIXES } from '../src/lib/legacy-redirects';
// Imported statically, NOT via `await import(...)` inside each test.
//
// `src/middleware` pulls a large module graph (env, i18n, media, cache-tags,
// the icon sprite, Sentry). Loading it inside a test body charges that graph's
// one-time transform+import cost to that test's own 15s timeout, and only to
// the FIRST test — every later one finds the module cached. On CI that first
// test sat right at the cliff: on the shard that carries this file, apps/web
// alone spends ~410s of import time across 117 files, and the test timed out
// there twice in a row while passing locally in milliseconds and passing on
// other runs of the identical file set. A static import pays the same cost
// once, during collection, where it is not measured against a test timeout.
import { onRequest } from '../src/middleware';

/** Minimal Astro APIContext double sufficient for the code paths exercised here. */
function createContext({
    pathname,
    cookieHeader = null,
    isPrerendered = false
}: {
    readonly pathname: string;
    readonly cookieHeader?: string | null;
    readonly isPrerendered?: boolean;
}) {
    const locals: Record<string, unknown> = {};
    return {
        url: new URL(`https://hospeda.test${pathname}`),
        locals,
        isPrerendered,
        request: {
            headers: new Headers(cookieHeader ? { cookie: cookieHeader } : {})
        },
        // Real Astro's `context.redirect()` always returns a genuine `Response`
        // (Location header + status). Defaulting the mock to return one too
        // (rather than `undefined`) matches production and is required since
        // H-170: `onRequest` now always reads `.headers` off whatever
        // `runMiddlewarePipeline` returns, including redirects.
        redirect: vi.fn(
            (url: string, status = 302) =>
                new Response(null, { status, headers: { location: url } })
        ),
        rewrite: vi.fn(),
        cookies: {
            get: vi.fn()
        }
    };
}

describe('middleware onRequest — Server Island requests never trigger parseSessionUser', () => {
    beforeEach(() => {
        parseSessionUserMock.mockClear();
    });

    it('never calls parseSessionUser for a /_server-islands/* request (the get-session flood fix)', async () => {
        const context = createContext({
            pathname: '/_server-islands/MobileMenuIsland',
            cookieHeader: 'better-auth.session_token=fake-session'
        });
        const next = vi.fn().mockResolvedValue(new Response('ok'));

        await onRequest(context as any, next);

        expect(parseSessionUserMock).not.toHaveBeenCalled();
        expect(next).toHaveBeenCalledTimes(1);
    });

    it('sets locals.user to null (not undefined) for a Server Island request, satisfying the App.Locals contract', async () => {
        const context = createContext({ pathname: '/_server-islands/NextEventsSection' });
        const next = vi.fn().mockResolvedValue(new Response('ok'));

        await onRequest(context as any, next);

        expect(context.locals.user).toBeNull();
    });

    it('this test would catch a regression: still calls parseSessionUser for a real protected route (Step 6, unaffected by the fix)', async () => {
        const context = createContext({
            pathname: '/es/mi-cuenta/',
            cookieHeader: 'better-auth.session_token=fake-session'
        });
        const next = vi.fn().mockResolvedValue(new Response('ok'));

        await onRequest(context as any, next);

        expect(parseSessionUserMock).toHaveBeenCalledTimes(1);
    });
});

describe('middleware onRequest — 410 Gone rewrite keeps the 410 status (soft-delete SEO desindex)', () => {
    beforeEach(() => {
        parseSessionUserMock.mockClear();
    });

    it('re-wraps a downstream 410 as a 410 rendering the /404 chrome (not a coerced 404)', async () => {
        // A real 410 producer (e.g. `alojamientos/[slug].astro` for a soft-deleted
        // entity) returns an empty-body 410. Use a valid, trailing-slashed,
        // session-optional public detail path so Steps 1-7 pass through without an
        // early return before Step 8b.
        const context = createContext({ pathname: '/es/alojamientos/x/' });
        // Mimic Astro's `/404` render: a 200/404 HTML page with chrome. Astro
        // assigns `/404` a 404 status by convention; the middleware must force it
        // back to 410.
        context.rewrite.mockReturnValue(
            new Response('<html>chrome</html>', {
                status: 404,
                headers: { 'content-type': 'text/html' }
            })
        );
        const next = vi.fn().mockResolvedValue(new Response(null, { status: 410 }));

        const result = await onRequest(context as any, next);

        expect(result).toBeInstanceOf(Response);
        expect((result as Response).status).toBe(410);
        expect(context.rewrite).toHaveBeenCalledWith('/404');
        // Body must be the /404 chrome, not empty — a regression that forces the
        // 410 status but drops `rendered.body` would reintroduce the blank-page bug.
        expect(await (result as Response).text()).toBe('<html>chrome</html>');
    });
});

describe('middleware onRequest — HOS-1868 a 508 cannot come from a double error rewrite', () => {
    beforeEach(() => {
        parseSessionUserMock.mockClear();
    });

    // The CI failure: `/es/comer-y-salir/rubro/<line>/page/9999/` answered 508.
    // The pagination shim rewrites to the collection, the collection answers
    // `Response(null, { 404 })`, Astro's inner rewrite pass turns that into the
    // rendered `/404` page (status 404, non-null body), and the OUTER middleware
    // pass used to see status 404 and rewrite a second time. That is the fourth
    // `handleMiddleware` pass, and Astro answers 508 "Loop Detected".
    it('does not rewrite an already-rendered 404 body a second time', async () => {
        const context = createContext({
            pathname: '/es/comer-y-salir/rubro/inexistente/page/2/'
        });
        // Exactly what the inner rewrite pass returns: the rendered /404 page.
        const rendered404 = '<html><body>404 chrome</body></html>';
        const next = vi.fn().mockResolvedValue(
            new Response(rendered404, {
                status: 404,
                headers: { 'content-type': 'text/html' }
            })
        );

        const result = (await onRequest(context as any, next)) as Response;

        expect(context.rewrite).not.toHaveBeenCalled();
        expect(result.status).toBe(404);
        expect(await result.text()).toBe(rendered404);
    });

    it('still rewrites the body-less 404 a page returns (the condition Astro itself uses)', async () => {
        const context = createContext({
            pathname: '/es/comer-y-salir/rubro/inexistente/page/2/'
        });
        context.rewrite.mockResolvedValue(
            new Response('<html>404 chrome</html>', {
                status: 404,
                headers: { 'content-type': 'text/html' }
            })
        );
        const next = vi.fn().mockResolvedValue(new Response(null, { status: 404 }));

        await onRequest(context as any, next);

        expect(context.rewrite).toHaveBeenCalledWith('/404');
    });
});

describe('middleware onRequest — HOS-263 error pages carry the CSP header', () => {
    beforeEach(() => {
        parseSessionUserMock.mockClear();
    });

    const ERROR_PAGE_HTML =
        '<html><head><style>.a{color:red}</style></head><body><script>window.x=1</script></body></html>';

    it('stamps a CSP header on a 404 rewrite, hashing the rewritten body', async () => {
        const context = createContext({ pathname: '/es/no-existe/' });
        context.rewrite.mockResolvedValue(
            new Response(ERROR_PAGE_HTML, {
                status: 404,
                headers: { 'content-type': 'text/html' }
            })
        );
        const next = vi.fn().mockResolvedValue(new Response(null, { status: 404 }));

        const result = (await onRequest(context as any, next)) as Response;

        expect(result.status).toBe(404);
        expect(await result.text()).toBe(ERROR_PAGE_HTML);
        const csp = result.headers.get('content-security-policy');
        expect(csp).not.toBeNull();
        expect(csp).toMatch(/script-src[^;]*'sha256-/);
    });

    it('stamps a CSP header on a 410 rewrite and keeps the 410 status', async () => {
        const context = createContext({ pathname: '/es/alojamientos/x/' });
        context.rewrite.mockResolvedValue(
            new Response(ERROR_PAGE_HTML, {
                status: 404,
                headers: { 'content-type': 'text/html' }
            })
        );
        const next = vi.fn().mockResolvedValue(new Response(null, { status: 410 }));

        const result = (await onRequest(context as any, next)) as Response;

        expect(result.status).toBe(410);
        expect(await result.text()).toBe(ERROR_PAGE_HTML);
        expect(result.headers.get('content-security-policy')).toMatch(/script-src[^;]*'sha256-/);
    });
});

describe('middleware onRequest — BETA-162 legacy /blog alias redirects to /publicaciones/', () => {
    beforeEach(() => {
        parseSessionUserMock.mockClear();
    });

    it('301-redirects /es/blog/ to /es/publicaciones/', async () => {
        const context = createContext({ pathname: '/es/blog/' });
        const next = vi.fn().mockResolvedValue(new Response('ok'));

        await onRequest(context as any, next);

        expect(context.redirect).toHaveBeenCalledWith('/es/publicaciones/', 301);
        expect(next).not.toHaveBeenCalled();
    });

    it('301-redirects a /blog subpath (e.g. /en/blog/some-post/) to the equivalent /publicaciones/ subpath', async () => {
        const context = createContext({ pathname: '/en/blog/some-post/' });
        const next = vi.fn().mockResolvedValue(new Response('ok'));

        await onRequest(context as any, next);

        expect(context.redirect).toHaveBeenCalledWith('/en/publicaciones/some-post/', 301);
    });

    it('redirects for all three supported locales (es/en/pt)', async () => {
        for (const locale of ['es', 'en', 'pt'] as const) {
            const context = createContext({ pathname: `/${locale}/blog/` });
            const next = vi.fn().mockResolvedValue(new Response('ok'));

            await onRequest(context as any, next);

            expect(context.redirect).toHaveBeenCalledWith(`/${locale}/publicaciones/`, 301);
        }
    });
});

describe('middleware onRequest — HOS-375 /publicaciones/autor/* redirects to /autores/*', () => {
    beforeEach(() => {
        parseSessionUserMock.mockClear();
    });

    /** Run the middleware for one path and return the redirect call's arguments. */
    async function redirectFor(pathname: string): Promise<readonly [string, number]> {
        const context = createContext({ pathname });
        const next = vi.fn().mockResolvedValue(new Response('ok'));

        await onRequest(context as any, next);

        expect(next).not.toHaveBeenCalled();
        expect(context.redirect).toHaveBeenCalledTimes(1);
        return context.redirect.mock.calls[0] as unknown as readonly [string, number];
    }

    it('redirects a bare author slug', async () => {
        const [target, status] = await redirectFor('/es/publicaciones/autor/carmen-silva/');

        expect(target).toBe('/es/autores/carmen-silva/');
        expect(status).toBe(301);
    });

    it('redirects the bare /publicaciones/autor/ with no slug', async () => {
        // There is no authors index yet (NG-1), so the target 404s — but the old
        // URL 404'd too, and the day an index ships this already points at it.
        const [target, status] = await redirectFor('/es/publicaciones/autor/');

        expect(target).toBe('/es/autores/');
        expect(status).toBe(301);
    });

    it('preserves the /page/<n>/ tail AND the query string together (AC-2)', async () => {
        // The two are captured by different mechanisms — the tail by the regex
        // group, the query by `context.url.search` — so a fix that keeps one can
        // silently drop the other. Assert them in a single URL.
        const [target, status] = await redirectFor(
            '/es/publicaciones/autor/carmen-silva/page/3/?x=1&y=2'
        );

        expect(target).toBe('/es/autores/carmen-silva/page/3/?x=1&y=2');
        expect(status).toBe(301);
    });

    it('carries the events pagination sub-route across as well', async () => {
        // Nothing links to this shape today, but the redirect is a path splice —
        // it must not care which tail it is carrying, or a future inbound link
        // would break.
        const [target] = await redirectFor('/pt/publicaciones/autor/ana/eventos/page/2/');

        expect(target).toBe('/pt/autores/ana/eventos/page/2/');
    });

    it('is a 301 in every supported locale, never a 302', async () => {
        // A 302 would tell Google the move is temporary and withhold the link
        // equity this redirect exists to transfer.
        for (const locale of ['es', 'en', 'pt'] as const) {
            const [target, status] = await redirectFor(
                `/${locale}/publicaciones/autor/laura-vega/`
            );

            expect(target).toBe(`/${locale}/autores/laura-vega/`);
            expect(status).toBe(301);
        }
    });

    it('leaves the rest of the blog alone', async () => {
        // The regex must anchor on the `autor` segment. Matching `/publicaciones/`
        // more loosely would send every post detail page to a non-existent
        // `/autores/<post-slug>/`.
        const context = createContext({ pathname: '/es/publicaciones/una-nota-cualquiera/' });
        const next = vi.fn().mockResolvedValue(new Response('ok'));

        await onRequest(context as any, next);

        expect(context.redirect).not.toHaveBeenCalled();
        expect(next).toHaveBeenCalledTimes(1);
    });

    it('does not hijack a sibling segment that merely starts with "autor"', async () => {
        // `/publicaciones/autores/` (or `/autoral/`) is a different path. The
        // tail group starts with `/`, so only the exact `autor` segment matches.
        const context = createContext({ pathname: '/es/publicaciones/autores/' });
        const next = vi.fn().mockResolvedValue(new Response('ok'));

        await onRequest(context as any, next);

        expect(context.redirect).not.toHaveBeenCalled();
    });
});

describe('middleware onRequest — H-110 legacy English facet-landing slugs redirect to Spanish', () => {
    beforeEach(() => {
        parseSessionUserMock.mockClear();
    });

    /** Run the middleware for one path and return the redirect call's arguments. */
    async function redirectFor(pathname: string): Promise<readonly [string, number]> {
        const context = createContext({ pathname });
        const next = vi.fn().mockResolvedValue(new Response('ok'));

        await onRequest(context as any, next);

        expect(next).not.toHaveBeenCalled();
        expect(context.redirect).toHaveBeenCalledTimes(1);
        return context.redirect.mock.calls[0] as unknown as readonly [string, number];
    }

    describe('accommodation type (/alojamientos/tipo/)', () => {
        it.each(
            Object.entries(ACCOMMODATION_TYPE_LEGACY_ENGLISH_SLUGS)
        )('301-redirects every legacy English slug %s -> %s', async (englishSlug, spanishSlug) => {
            const [target, status] = await redirectFor(`/es/alojamientos/tipo/${englishSlug}/`);
            expect(target).toBe(`/es/alojamientos/tipo/${spanishSlug}/`);
            expect(status).toBe(301);
        });

        it('redirects in every supported locale (the path segment itself never changes by locale)', async () => {
            for (const locale of ['es', 'en', 'pt'] as const) {
                const [target, status] = await redirectFor(`/${locale}/alojamientos/tipo/cabin/`);
                expect(target).toBe(`/${locale}/alojamientos/tipo/cabana/`);
                expect(status).toBe(301);
            }
        });

        it('preserves the /page/<n>/ tail AND the query string together', async () => {
            const [target, status] = await redirectFor(
                '/es/alojamientos/tipo/country-house/page/2/?sortBy=priceAsc'
            );
            expect(target).toBe('/es/alojamientos/tipo/casa-de-campo/page/2/?sortBy=priceAsc');
            expect(status).toBe(301);
        });

        it('does NOT redirect a slug identical in English and Spanish (loop safety — all 7: hotel, hostel, camping, motel, apart-hotel, estancia, bed-and-breakfast)', async () => {
            for (const identicalSlug of [
                'hotel',
                'hostel',
                'camping',
                'motel',
                'apart-hotel',
                'estancia',
                'bed-and-breakfast'
            ]) {
                const context = createContext({
                    pathname: `/es/alojamientos/tipo/${identicalSlug}/`
                });
                const next = vi.fn().mockResolvedValue(new Response('ok'));

                await onRequest(context as any, next);

                expect(context.redirect).not.toHaveBeenCalled();
            }
        });

        it('does NOT redirect an already-canonical Spanish slug (loop safety, e.g. cabana)', async () => {
            const context = createContext({ pathname: '/es/alojamientos/tipo/cabana/' });
            const next = vi.fn().mockResolvedValue(new Response('ok'));

            await onRequest(context as any, next);

            expect(context.redirect).not.toHaveBeenCalled();
            expect(next).toHaveBeenCalledTimes(1);
        });

        it('does NOT redirect an unknown/garbage slug — leaves it for the landing page 404', async () => {
            const context = createContext({ pathname: '/es/alojamientos/tipo/not-a-real-type/' });
            const next = vi.fn().mockResolvedValue(new Response('ok'));

            await onRequest(context as any, next);

            expect(context.redirect).not.toHaveBeenCalled();
            expect(next).toHaveBeenCalledTimes(1);
        });
    });

    describe('event category (/eventos/categoria/)', () => {
        it.each(
            Object.entries(EVENT_CATEGORY_LEGACY_ENGLISH_SLUGS)
        )('301-redirects every legacy English slug %s -> %s', async (englishSlug, spanishSlug) => {
            const [target, status] = await redirectFor(`/es/eventos/categoria/${englishSlug}/`);
            expect(target).toBe(`/es/eventos/categoria/${spanishSlug}/`);
            expect(status).toBe(301);
        });

        it('preserves the /page/<n>/ tail AND the query string together', async () => {
            const [target, status] = await redirectFor(
                '/en/eventos/categoria/gastronomy/page/3/?when=weekend'
            );
            expect(target).toBe('/en/eventos/categoria/gastronomia/page/3/?when=weekend');
            expect(status).toBe(301);
        });

        it('does NOT redirect a slug identical in English and Spanish (loop safety, e.g. festival)', async () => {
            const context = createContext({ pathname: '/es/eventos/categoria/festival/' });
            const next = vi.fn().mockResolvedValue(new Response('ok'));

            await onRequest(context as any, next);

            expect(context.redirect).not.toHaveBeenCalled();
            expect(next).toHaveBeenCalledTimes(1);
        });

        it('does NOT redirect an already-canonical Spanish slug (loop safety, e.g. gastronomia)', async () => {
            const context = createContext({ pathname: '/es/eventos/categoria/gastronomia/' });
            const next = vi.fn().mockResolvedValue(new Response('ok'));

            await onRequest(context as any, next);

            expect(context.redirect).not.toHaveBeenCalled();
            expect(next).toHaveBeenCalledTimes(1);
        });

        it('does NOT redirect an unknown/garbage slug — leaves it for the landing page 404', async () => {
            const context = createContext({
                pathname: '/es/eventos/categoria/not-a-real-category/'
            });
            const next = vi.fn().mockResolvedValue(new Response('ok'));

            await onRequest(context as any, next);

            expect(context.redirect).not.toHaveBeenCalled();
            expect(next).toHaveBeenCalledTimes(1);
        });
    });

    describe('post category (/publicaciones/categoria/)', () => {
        it.each(
            Object.entries(POST_CATEGORY_LEGACY_ENGLISH_SLUGS)
        )('301-redirects every legacy English slug %s -> %s', async (englishSlug, spanishSlug) => {
            const [target, status] = await redirectFor(
                `/es/publicaciones/categoria/${englishSlug}/`
            );
            expect(target).toBe(`/es/publicaciones/categoria/${spanishSlug}/`);
            expect(status).toBe(301);
        });

        it('preserves the /page/<n>/ tail AND the query string together', async () => {
            const [target, status] = await redirectFor(
                '/pt/publicaciones/categoria/nightlife/page/2/?sortBy=newest'
            );
            expect(target).toBe('/pt/publicaciones/categoria/noche/page/2/?sortBy=newest');
            expect(status).toBe(301);
        });

        it('does NOT redirect a slug identical in English and Spanish (loop safety, e.g. general/rural)', async () => {
            for (const identicalSlug of ['general', 'rural']) {
                const context = createContext({
                    pathname: `/es/publicaciones/categoria/${identicalSlug}/`
                });
                const next = vi.fn().mockResolvedValue(new Response('ok'));

                await onRequest(context as any, next);

                expect(context.redirect).not.toHaveBeenCalled();
            }
        });

        it('does NOT redirect an already-canonical Spanish slug (loop safety, e.g. gastronomia)', async () => {
            const context = createContext({ pathname: '/es/publicaciones/categoria/gastronomia/' });
            const next = vi.fn().mockResolvedValue(new Response('ok'));

            await onRequest(context as any, next);

            expect(context.redirect).not.toHaveBeenCalled();
            expect(next).toHaveBeenCalledTimes(1);
        });

        it('does NOT redirect an unknown/garbage slug — leaves it for the landing page 404', async () => {
            const context = createContext({
                pathname: '/es/publicaciones/categoria/not-a-real-category/'
            });
            const next = vi.fn().mockResolvedValue(new Response('ok'));

            await onRequest(context as any, next);

            expect(context.redirect).not.toHaveBeenCalled();
            expect(next).toHaveBeenCalledTimes(1);
        });
    });

    describe('the /blog alias composes with the post-category legacy-slug redirect into ONE 301 (SEO — no chained hops)', () => {
        it('resolves /blog/categoria/<english>/ directly to /publicaciones/categoria/<spanish>/ in a SINGLE redirect call', async () => {
            const context = createContext({ pathname: '/es/blog/categoria/gastronomy/' });
            const next = vi.fn().mockResolvedValue(new Response('ok'));

            await onRequest(context as any, next);

            // The whole point: exactly ONE call to context.redirect, straight
            // to the final destination — never an intermediate
            // `/publicaciones/categoria/gastronomy/` hop.
            expect(next).not.toHaveBeenCalled();
            expect(context.redirect).toHaveBeenCalledTimes(1);
            expect(context.redirect).toHaveBeenCalledWith(
                '/es/publicaciones/categoria/gastronomia/',
                301
            );
        });

        it('carries the query string through the single composed redirect', async () => {
            const context = createContext({ pathname: '/en/blog/categoria/nightlife/?x=1' });
            const next = vi.fn().mockResolvedValue(new Response('ok'));

            await onRequest(context as any, next);

            expect(context.redirect).toHaveBeenCalledTimes(1);
            expect(context.redirect).toHaveBeenCalledWith(
                '/en/publicaciones/categoria/noche/?x=1',
                301
            );
        });

        it('leaves an ordinary /blog post-detail link as a plain single-hop rewrite (composition never fires for non-category paths)', async () => {
            const context = createContext({ pathname: '/es/blog/una-nota-cualquiera/' });
            const next = vi.fn().mockResolvedValue(new Response('ok'));

            await onRequest(context as any, next);

            expect(context.redirect).toHaveBeenCalledTimes(1);
            expect(context.redirect).toHaveBeenCalledWith(
                '/es/publicaciones/una-nota-cualquiera/',
                301
            );
        });

        it('leaves a /blog/categoria/<already-Spanish> link alone at the composition step too (no self-redirect)', async () => {
            const context = createContext({ pathname: '/es/blog/categoria/gastronomia/' });
            const next = vi.fn().mockResolvedValue(new Response('ok'));

            await onRequest(context as any, next);

            expect(context.redirect).toHaveBeenCalledTimes(1);
            expect(context.redirect).toHaveBeenCalledWith(
                '/es/publicaciones/categoria/gastronomia/',
                301
            );
        });
    });

    describe('retired venue URLs answer a permanent single hop and keep the query (HOS-1956)', () => {
        it.each([
            `/es${RETIRED_VENUE_URL_PREFIXES[0]}/sample/carta/`,
            `/es${RETIRED_VENUE_URL_PREFIXES[1]}/precios/`,
            `/es${RETIRED_VENUE_URL_PREFIXES[3]}/`,
            `/es${RETIRED_VENUE_URL_PREFIXES[4]}/abc/editar/`
        ])('301s %s once, with the query string', async (pathname) => {
            const context = createContext({ pathname: `${pathname}?utm_source=qr` });
            const next = vi.fn().mockResolvedValue(new Response('ok'));

            await onRequest(context as any, next);

            expect(context.redirect).toHaveBeenCalledTimes(1);
            const [target, status] = context.redirect.mock.calls[0] as [string, number];
            expect(status).toBe(301);
            expect(target.endsWith('?utm_source=qr')).toBe(true);
            expect(target).toMatch(/comer-y-salir|comercio\/venue/);
        });
    });

    describe('a legacy link missing its trailing slash ALSO resolves in ONE hop (H-110 — Step 3 composes too)', () => {
        it('resolves /alojamientos/tipo/cabin (no trailing slash) directly to the canonical Spanish landing in a single redirect', async () => {
            const context = createContext({ pathname: '/es/alojamientos/tipo/cabin' });
            const next = vi.fn().mockResolvedValue(new Response('ok'));

            await onRequest(context as any, next);

            expect(context.redirect).toHaveBeenCalledTimes(1);
            expect(context.redirect).toHaveBeenCalledWith('/es/alojamientos/tipo/cabana/', 301);
        });

        it('resolves /blog/categoria/gastronomy (no trailing slash, chained AND slash-missing) in a single redirect', async () => {
            const context = createContext({ pathname: '/es/blog/categoria/gastronomy' });
            const next = vi.fn().mockResolvedValue(new Response('ok'));

            await onRequest(context as any, next);

            expect(context.redirect).toHaveBeenCalledTimes(1);
            expect(context.redirect).toHaveBeenCalledWith(
                '/es/publicaciones/categoria/gastronomia/',
                301
            );
        });

        it('resolves /mi-cuenta/messages (no trailing slash) to the 308 consultas alias in a single redirect, preserving the 308 status', async () => {
            const context = createContext({ pathname: '/es/mi-cuenta/messages' });
            const next = vi.fn().mockResolvedValue(new Response('ok'));

            await onRequest(context as any, next);

            expect(context.redirect).toHaveBeenCalledTimes(1);
            expect(context.redirect).toHaveBeenCalledWith('/es/mi-cuenta/consultas/', 308);
        });

        it('still adds a plain trailing slash (no alias match) for an ordinary route missing one', async () => {
            const context = createContext({ pathname: '/es/alojamientos' });
            const next = vi.fn().mockResolvedValue(new Response('ok'));

            await onRequest(context as any, next);

            expect(context.redirect).toHaveBeenCalledTimes(1);
            expect(context.redirect).toHaveBeenCalledWith('/es/alojamientos/', 301);
        });
    });
});

// ---------------------------------------------------------------------------
// Regression: Step 4 (locale redirect) dropped the query string.
//
// `buildLocaleRedirect({ restOfPath })` took only the path, unlike Steps 3,
// 3.1 and 3.2 which all append `context.url.search`. So every URL without a
// locale segment lost its parameters in the 301: a campaign link to
// `hospeda.com.ar/?utm_source=newsletter` landed on a bare `/es/` and the
// attribution was gone before the first pageview was captured. Nothing looked
// broken — the page rendered fine — which is why it survived in production.
//
// These assert the CALL SITE, not just the helper: the helper accepting a
// `search` argument is useless if Step 4 forgets to pass it, and that omission
// is exactly what the bug was.
// ---------------------------------------------------------------------------
describe('middleware onRequest — Step 4 locale redirect preserves the query string', () => {
    it('carries the query string through the root redirect (campaign attribution)', async () => {
        const context = createContext({
            pathname: '/?utm_source=newsletter&utm_campaign=verano'
        });

        await onRequest(context as any, vi.fn());

        expect(context.redirect).toHaveBeenCalledWith(
            '/es/?utm_source=newsletter&utm_campaign=verano',
            302
        );
    });

    it('carries the query string through a nested path with an unsupported locale', async () => {
        // `/fr/...` is the unambiguous Step 4 case: a real (unsupported) locale
        // segment, which `extractLocaleFromPath` correctly strips, leaving the
        // rest of the path intact. Deliberately NOT `/alojamientos/?page=2` —
        // see the note below on why that URL behaves differently.
        const context = createContext({ pathname: '/fr/alojamientos/?page=2' });

        await onRequest(context as any, vi.fn());

        expect(context.redirect).toHaveBeenCalledWith('/es/alojamientos/?page=2', 301);
    });

    it('emits no stray "?" when the URL carries no query string', async () => {
        const context = createContext({ pathname: '/' });

        await onRequest(context as any, vi.fn());

        expect(context.redirect).toHaveBeenCalledWith('/es/', 302);
    });
});

// ---------------------------------------------------------------------------
// Regression: Step 4 ate the first path segment of any locale-less URL.
//
// `extractLocaleFromPath` consumed the first segment whenever it was not a
// supported locale, without asking whether it looked like a locale at all. So
// `/destinos/colon/` — a URL a visitor could plausibly type, or an old link
// could point at — redirected to `/es/colon/`, which is a 404. Verified against
// production before the fix.
//
// The distinguishing signal is SHAPE: `fr` is a language tag, `destinos` is a
// route segment.
// ---------------------------------------------------------------------------
describe('middleware onRequest — Step 4 keeps the path when there is no locale segment', () => {
    it('redirects /destinos/colon/ to /es/destinos/colon/, not /es/colon/', async () => {
        const context = createContext({ pathname: '/destinos/colon/' });

        await onRequest(context as any, vi.fn());

        expect(context.redirect).toHaveBeenCalledWith('/es/destinos/colon/', 301);
    });

    it('keeps the path AND the query string together', async () => {
        const context = createContext({ pathname: '/alojamientos/?page=2' });

        await onRequest(context as any, vi.fn());

        expect(context.redirect).toHaveBeenCalledWith('/es/alojamientos/?page=2', 301);
    });

    it('still replaces a real unsupported locale rather than keeping it', async () => {
        // The counter-case that stops the fix from being over-broad: `/fr/...`
        // must NOT become `/es/fr/...`.
        const context = createContext({ pathname: '/fr/alojamientos/' });

        await onRequest(context as any, vi.fn());

        expect(context.redirect).toHaveBeenCalledWith('/es/alojamientos/', 301);
    });
});

describe('middleware onRequest — Step 11 emits the Cache-Tag purge header (HOS-369 W1-1)', () => {
    beforeEach(() => {
        parseSessionUserMock.mockClear();
    });

    /**
     * Render a page response through the real `onRequest`, letting the page
     * declare its cache tags the way a real one does — from frontmatter, i.e.
     * while `next()` is running.
     */
    async function runPage({
        pathname,
        cacheControl,
        tags
    }: {
        readonly pathname: string;
        readonly cacheControl?: string;
        readonly tags?: readonly string[];
    }): Promise<Response> {
        const context = createContext({ pathname });
        const next = vi.fn().mockImplementation(() => {
            for (const tag of tags ?? []) {
                (context.locals as { cacheTags: Set<string> }).cacheTags.add(tag);
            }
            const headers = new Headers({ 'content-type': 'text/html' });
            if (cacheControl) headers.set('Cache-Control', cacheControl);
            return Promise.resolve(new Response('<html>page</html>', { headers }));
        });

        return (await onRequest(context as any, next)) as Response;
    }

    it('opens the collector before next(), so page frontmatter can contribute', async () => {
        const context = createContext({ pathname: '/es/alojamientos/' });
        let seen: unknown;
        const next = vi.fn().mockImplementation(() => {
            seen = (context.locals as { cacheTags?: unknown }).cacheTags;
            return Promise.resolve(new Response('ok'));
        });

        await onRequest(context as any, next);

        expect(seen).toBeInstanceOf(Set);
    });

    it('emits the collected tags on a shared-cacheable response', async () => {
        const response = await runPage({
            pathname: '/es/alojamientos/',
            cacheControl: 'public, s-maxage=300, stale-while-revalidate=600',
            tags: ['list-accom', 'home']
        });

        expect(response.headers.get('Cache-Tag')).toBe('list-accom,home');
    });

    it('emits NOTHING on a private response — an uncached page has nothing to purge', async () => {
        const response = await runPage({
            pathname: '/es/alojamientos/',
            cacheControl: 'private, no-cache',
            tags: ['list-accom']
        });

        expect(response.headers.get('Cache-Tag')).toBeNull();
    });

    it('emits nothing when the page declared no tags', async () => {
        const response = await runPage({
            pathname: '/es/alojamientos/',
            cacheControl: 'public, s-maxage=300',
            tags: []
        });

        expect(response.headers.get('Cache-Tag')).toBeNull();
    });

    it('survives the CSP branch, which REPLACES the response object', async () => {
        // Step 9 rebuilds `response` to hash the body. A header written before
        // that point would be dropped for every SSR HTML page — which is every
        // cacheable page there is. This asserts the ordering, not the CSP.
        const response = await runPage({
            pathname: '/es/alojamientos/',
            cacheControl: 'public, s-maxage=300',
            tags: ['list-accom']
        });

        expect(response.headers.get('content-security-policy')).toBeTruthy();
        expect(response.headers.get('Cache-Tag')).toBe('list-accom');
    });

    it('drops a tag Cloudflare would reject rather than shipping a malformed header', async () => {
        const response = await runPage({
            pathname: '/es/alojamientos/',
            cacheControl: 'public, s-maxage=300',
            tags: ['list-accom', 'has space']
        });

        expect(response.headers.get('Cache-Tag')).toBe('list-accom');
    });
});

// ---------------------------------------------------------------------------
// H-170 (August 2026 smoke) — baseline security headers on EVERY response.
//
// hospeda.com.ar was missing strict-transport-security, x-content-type-options
// and referrer-policy in production. apps/api already emits all three via
// `apps/api/src/middlewares/security.ts`; this closes the gap on apps/web by
// wrapping the ENTIRE middleware pipeline (`runMiddlewarePipeline`) so every
// exit path — SSR HTML, a static-asset early return, a redirect, a 404/410
// rewrite — carries them, not just the CSP branch's HTML-only path.
// ---------------------------------------------------------------------------
describe('middleware onRequest — H-170 baseline security headers on every response', () => {
    /** The exact values apps/api's security middleware defaults to (mirrored here, not env-driven). */
    const EXPECTED_HEADERS = {
        'strict-transport-security': 'max-age=31536000; includeSubDomains',
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'strict-origin-when-cross-origin'
    } as const;

    function expectSecurityHeaders(response: Response) {
        for (const [name, value] of Object.entries(EXPECTED_HEADERS)) {
            expect(response.headers.get(name)).toBe(value);
        }
    }

    beforeEach(() => {
        parseSessionUserMock.mockClear();
    });

    it('carries all three headers on a normal SSR HTML page response', async () => {
        const context = createContext({ pathname: '/es/alojamientos/' });
        const next = vi
            .fn()
            .mockResolvedValue(
                new Response('<html></html>', { headers: { 'content-type': 'text/html' } })
            );

        const result = (await onRequest(context as any, next)) as Response;

        expectSecurityHeaders(result);
    });

    it('carries all three headers on a static-asset early return (Step 1) — nosniff matters most here', async () => {
        // isStaticAssetRoute matches on extension; the middleware returns
        // next()'s response directly with no further processing.
        const context = createContext({ pathname: '/favicon.ico' });
        const next = vi.fn().mockResolvedValue(new Response('binary-data'));

        const result = (await onRequest(context as any, next)) as Response;

        expectSecurityHeaders(result);
    });

    it('carries all three headers on the /_image endpoint early return (Step 1)', async () => {
        const context = createContext({ pathname: '/_image' });
        const next = vi.fn().mockResolvedValue(new Response('image-bytes', { status: 200 }));

        const result = (await onRequest(context as any, next)) as Response;

        expectSecurityHeaders(result);
    });

    it('carries all three headers on a Server Island response (Step 2)', async () => {
        const context = createContext({ pathname: '/_server-islands/MobileMenuIsland' });
        const next = vi.fn().mockResolvedValue(new Response('island-html'));

        const result = (await onRequest(context as any, next)) as Response;

        expectSecurityHeaders(result);
    });

    it('carries all three headers on a redirect Response (Step 3.2 legacy /blog alias)', async () => {
        // createContext's default `redirect` mock already returns a real
        // Response (matching Astro), so no override is needed here.
        const context = createContext({ pathname: '/es/blog/' });

        const result = (await onRequest(context as any, vi.fn())) as Response;

        expect(result.status).toBe(301);
        expectSecurityHeaders(result);
    });

    it('carries all three headers on a 404 rewrite (Step 8)', async () => {
        const context = createContext({ pathname: '/es/no-existe/' });
        context.rewrite = vi
            .fn()
            .mockResolvedValue(
                new Response('<html>404</html>', { headers: { 'content-type': 'text/html' } })
            );
        const next = vi.fn().mockResolvedValue(new Response(null, { status: 404 }));

        const result = (await onRequest(context as any, next)) as Response;

        expectSecurityHeaders(result);
    });

    it('carries all three headers on a 410 Gone rewrite (Step 8b)', async () => {
        const context = createContext({ pathname: '/es/alojamientos/x/' });
        context.rewrite = vi.fn().mockResolvedValue(
            new Response('<html>chrome</html>', {
                status: 404,
                headers: { 'content-type': 'text/html' }
            })
        );
        const next = vi.fn().mockResolvedValue(new Response(null, { status: 410 }));

        const result = (await onRequest(context as any, next)) as Response;

        expect(result.status).toBe(410);
        expectSecurityHeaders(result);
    });

    it('does not overwrite the CSP header the HTML branch already sets — both coexist', async () => {
        const context = createContext({ pathname: '/es/alojamientos/' });
        const next = vi
            .fn()
            .mockResolvedValue(
                new Response('<html></html>', { headers: { 'content-type': 'text/html' } })
            );

        const result = (await onRequest(context as any, next)) as Response;

        expect(result.headers.get('content-security-policy')).toBeTruthy();
        expectSecurityHeaders(result);
    });
});

// ---------------------------------------------------------------------------
// HOS-981 — the language-neutral QR route
// ---------------------------------------------------------------------------

/**
 * `/qr/{slug}/` lives outside the `/{lang}/` tree because a QR code is printed
 * on a physical sign: the URL is set in ink and cannot be changed afterwards,
 * so a locale in it would permanently choose a language for every future
 * scanner.
 *
 * What makes this worth testing at the middleware level rather than trusting a
 * predicate: the exemption has to be NARROW in two directions at once. It must
 * suppress the locale redirect (or the route is unreachable in its printed
 * form) and it must NOT bypass the pipeline (or an unresolved slug answers a
 * blank 404 instead of the site's 404 page, which is exactly what somebody who
 * scanned a dead sticker must not get). The obvious implementation — an early
 * `return next()` alongside the static-asset check — satisfies the first and
 * silently breaks the second, so both are asserted here, plus a control on a
 * path that must still be redirected.
 */
describe('middleware onRequest — HOS-981 /qr/ is language-neutral', () => {
    beforeEach(() => {
        parseSessionUserMock.mockClear();
    });

    it('does NOT redirect /qr/{slug}/ into the locale tree', async () => {
        const context = createContext({ pathname: '/qr/Live2345/' });
        const next = vi.fn().mockResolvedValue(new Response(null, { status: 302 }));

        await onRequest(context as any, next);

        expect(context.redirect).not.toHaveBeenCalled();
        expect(next).toHaveBeenCalledTimes(1);
    });

    it('still rewrites an unresolved slug to the real site 404 page', async () => {
        // The half an early `return next()` would break. The QR page answers a
        // bare `new Response(null, { status: 404 })` and depends on Step 8 to
        // turn it into the rendered 404.
        const context = createContext({ pathname: '/qr/Missing2/' });
        context.rewrite.mockReturnValue(
            new Response('<html>chrome</html>', {
                status: 404,
                headers: { 'content-type': 'text/html' }
            })
        );
        const next = vi.fn().mockResolvedValue(new Response(null, { status: 404 }));

        await onRequest(context as any, next);

        expect(context.rewrite).toHaveBeenCalledWith('/404');
    });

    it('gives downstream a defined locale even though the URL carries none', async () => {
        const context = createContext({ pathname: '/qr/Live2345/' });
        const next = vi.fn().mockResolvedValue(new Response(null, { status: 302 }));

        await onRequest(context as any, next);

        expect(context.locals.locale).toBe('es');
    });

    it('control: an ordinary locale-less path is STILL 301-redirected', async () => {
        // The exemption must not have widened into "no path needs a locale".
        // Note this path's first segment is a WORD, so it takes the "no locale
        // segment at all" branch and is kept whole — see the next test for what
        // happens to a two-letter one, which is the case `/qr/` actually is.
        const context = createContext({ pathname: '/destinos/colon/' });
        const next = vi.fn().mockResolvedValue(new Response('ok'));

        await onRequest(context as any, next);

        expect(context.redirect).toHaveBeenCalledWith('/es/destinos/colon/', 301);
    });

    it('shows WHY the exemption is load-bearing: a two-letter segment is EATEN, not prefixed', async () => {
        // This is the behaviour that makes removing `/qr/` from
        // LANGUAGE_NEUTRAL_PREFIXES a 404 rather than an extra hop, and it is
        // asserted on a segment that is NOT exempt so it can actually run.
        //
        // `xx` is two letters, so LOCALE_SHAPED_SEGMENT matches it and
        // extractLocaleFromPath treats it as a request for an unsupported
        // LANGUAGE — which REPLACES the segment instead of keeping it. `qr` is
        // shaped identically, so unexempted it would redirect to
        // `/es/Live2345/` with the `qr` gone, not to `/es/qr/Live2345/`.
        const context = createContext({ pathname: '/xx/Live2345/' });
        const next = vi.fn().mockResolvedValue(new Response('ok'));

        await onRequest(context as any, next);

        expect(context.redirect).toHaveBeenCalledWith('/es/Live2345/', 301);
    });

    it('control: a path merely CONTAINING /qr/ is not exempt', async () => {
        // The predicate is a prefix match, and it must stay one: `/es/qr/...`
        // already carries a locale, and a substring match would exempt paths
        // that have nothing to do with printed codes.
        const context = createContext({ pathname: '/algo/qr/Live2345/' });
        const next = vi.fn().mockResolvedValue(new Response('ok'));

        await onRequest(context as any, next);

        expect(context.redirect).toHaveBeenCalledWith('/es/algo/qr/Live2345/', 301);
    });
});

describe('middleware — retired venue URLs preserve query in one redirect', () => {
    it('redirects the deep mi-cuenta URL directly and preserves its query', async () => {
        const context = createContext({
            pathname: `/es${RETIRED_VENUE_URL_PREFIXES[4]}/abc/editar/fotos/?x=1`
        });
        const next = vi.fn().mockResolvedValue(new Response('ok'));
        await onRequest(context as any, next);
        expect(context.redirect).toHaveBeenCalledTimes(1);
        expect(context.redirect).toHaveBeenCalledWith(
            '/es/mi-cuenta/comercio/venue/abc/editar/fotos/?x=1',
            301
        );
    });
});

describe('middleware — anonymous protected route keeps the query in returnUrl (HOS-2555)', () => {
    it.each([
        ['/es/mi-cuenta/propiedades/?page=2', '/es/mi-cuenta/propiedades/?page=2'],
        ['/es/mi-cuenta/novedades/?x=1&y=a%20b', '/es/mi-cuenta/novedades/?x=1&y=a%20b'],
        ['/es/mi-cuenta/favoritos/', '/es/mi-cuenta/favoritos/']
    ])('%s redirects to signin carrying the full path and query', async (pathname, expected) => {
        parseSessionUserMock.mockResolvedValueOnce(null);
        const context = createContext({ pathname });
        const next = vi.fn().mockResolvedValue(new Response('ok'));

        await onRequest(context as any, next);

        expect(context.redirect).toHaveBeenCalledWith(
            `/es/auth/signin/?returnUrl=${encodeURIComponent(expected)}`
        );
    });
});

// ---------------------------------------------------------------------------
// HOS-2359 (OD-6, AC-15): a redirect that copies the visitor's query string is
// never cacheable. A cached redirect would hand one visitor's UTMs to the next.
// The three redirects that append `context.url.search` (trailing slash, legacy
// alias, locale) all go through `buildRedirectResponse`.
// ---------------------------------------------------------------------------
describe('middleware onRequest — redirects carrying a query are no-store (HOS-2359)', () => {
    it('locale redirect: /?utm_source=x keeps the query and answers no-store', async () => {
        const context = createContext({ pathname: '/?utm_source=x' });

        const response = await onRequest(context as any, vi.fn());

        expect(response?.status).toBe(302);
        expect(response?.headers.get('location')).toBe('/es/?utm_source=x');
        expect(response?.headers.get('cache-control')).toBe('private, no-store');
    });

    it('trailing-slash redirect: /alojamientos?utm_source=x keeps the query and answers no-store', async () => {
        const context = createContext({ pathname: '/alojamientos?utm_source=x' });

        const response = await onRequest(context as any, vi.fn());

        expect(response?.status).toBe(301);
        expect(response?.headers.get('location')).toBe('/alojamientos/?utm_source=x');
        expect(response?.headers.get('cache-control')).toBe('no-store');
    });

    it('legacy alias redirect: /es/blog/?utm_source=x keeps the query and answers no-store', async () => {
        const context = createContext({ pathname: '/es/blog/?utm_source=x' });

        const response = await onRequest(context as any, vi.fn());

        expect(response?.headers.get('location')).toBe('/es/publicaciones/?utm_source=x');
        expect(response?.headers.get('cache-control')).toBe('no-store');
    });

    it('legacy alias reached from a slashless path keeps the query and answers no-store', async () => {
        const context = createContext({ pathname: '/es/alojamientos/tipo/cabin?utm_source=x' });

        const response = await onRequest(context as any, vi.fn());

        expect(response?.headers.get('location')).toBe(
            '/es/alojamientos/tipo/cabana/?utm_source=x'
        );
        expect(response?.headers.get('cache-control')).toBe('no-store');
    });

    it.each([
        '/alojamientos',
        '/es/blog/'
    ])('a query-less redirect (%s) carries no no-store', async (pathname) => {
        const context = createContext({ pathname });

        const response = await onRequest(context as any, vi.fn());

        expect([301, 308]).toContain(response?.status);
        expect(response?.headers.get('cache-control')).not.toBe('no-store');
    });
});

// ---------------------------------------------------------------------------
// HOS-2359 (OD-5, AC-17): `/go/<slug>/` presentation short links are
// language-neutral like `/qr/`. `go` is two letters, so without the exemption the
// locale step would EAT it and send `/go/aloj-wa/` to `/es/aloj-wa/` (a 404).
// ---------------------------------------------------------------------------
describe('middleware onRequest — HOS-2359 /go/ is language-neutral', () => {
    it('does NOT redirect /go/{slug}/ into the locale tree', async () => {
        const context = createContext({ pathname: '/go/aloj-wa/' });
        const next = vi.fn().mockResolvedValue(new Response(null, { status: 302 }));

        await onRequest(context as any, next);

        expect(context.redirect).not.toHaveBeenCalled();
        expect(next).toHaveBeenCalledTimes(1);
    });

    it('a slashless /go/aloj-wa gets the trailing-slash redirect, not a locale redirect', async () => {
        const context = createContext({ pathname: '/go/aloj-wa' });

        await onRequest(context as any, vi.fn());

        expect(context.redirect).toHaveBeenCalledTimes(1);
        expect(context.redirect).toHaveBeenCalledWith('/go/aloj-wa/', 301);
    });

    it('control: a path merely CONTAINING /go/ is not exempt', async () => {
        const context = createContext({ pathname: '/algo/go/aloj-wa/' });

        await onRequest(context as any, vi.fn());

        expect(context.redirect).toHaveBeenCalledWith('/es/algo/go/aloj-wa/', 301);
    });
});

// ---------------------------------------------------------------------------
// HOS-2277: `/grupo/<token>/` is the invite link of a named group reservation. It is shared
// in chats, so it carries no locale and must not be redirected into `/es/grupo/...`.
// ---------------------------------------------------------------------------
describe('middleware onRequest — HOS-2277 /grupo/ is language-neutral', () => {
    it('does NOT redirect /grupo/{token}/ into the locale tree', async () => {
        const context = createContext({ pathname: '/grupo/0123456789abcdef0123456789abcdef/' });
        const next = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));

        await onRequest(context as any, next);

        expect(context.redirect).not.toHaveBeenCalled();
        expect(next).toHaveBeenCalledTimes(1);
    });

    it('control: a path merely CONTAINING /grupo/ is not exempt', async () => {
        const context = createContext({ pathname: '/algo/grupo/abc/' });

        await onRequest(context as any, vi.fn());

        expect(context.redirect).toHaveBeenCalledWith('/es/algo/grupo/abc/', 301);
    });
});

describe('middleware language resolution (HOS-3226)', () => {
    const next = () => vi.fn().mockResolvedValue(new Response('ok'));

    /** Runs a GET for a pathname and returns the response. */
    async function request({
        pathname,
        headers = {},
        method = 'GET'
    }: {
        readonly pathname: string;
        readonly headers?: Record<string, string>;
        readonly method?: string;
    }): Promise<Response> {
        const context = createContext({ pathname });
        const request = { method, headers: new Headers(headers) };
        return (await onRequest({ ...context, request } as any, next())) as Response;
    }

    /** Signs the next requests in with this saved language. */
    function signInWith(languageWeb: string | null): void {
        parseSessionUserMock.mockResolvedValue({
            id: 'u1',
            name: 'Test User',
            email: 'test@example.com',
            roles: ['USER'],
            permissions: [],
            image: null,
            mustChangePassword: false,
            languageWeb
        });
    }

    describe('the root', () => {
        it.each([
            ['a Portuguese browser (AC-6)', { 'accept-language': 'pt-BR,pt;q=0.9' }, '/pt/'],
            ['an unsupported language (AC-6)', { 'accept-language': 'fr-FR' }, '/es/'],
            ['no header (AC-6)', {}, '/es/'],
            [
                'the switcher choice over the browser (AC-8)',
                { cookie: 'preferred_locale=en', 'accept-language': 'pt-BR' },
                '/en/'
            ]
        ])('answers 302 for %s', async (_name, headers, location) => {
            const response = await request({ pathname: '/', headers });
            expect(response.status).toBe(302);
            expect(response.headers.get('location')).toBe(location);
        });

        it('is never storable, varies by visitor and keeps the query (AC-7)', async () => {
            const response = await request({ pathname: '/?utm_source=a&b=2' });
            expect(response.headers.get('location')).toBe('/es/?utm_source=a&b=2');
            expect(response.headers.get('cache-control')).toBe('private, no-store');
            expect(response.headers.get('vary')).toBe('Accept-Language, Cookie');
        });
    });

    it('keeps the fixed 301 to /es/ on every other URL without a language', async () => {
        const response = await request({
            pathname: '/alojamientos/',
            headers: { cookie: 'preferred_locale=en', 'accept-language': 'pt-BR' }
        });
        expect(response.status).toBe(301);
        expect(response.headers.get('location')).toBe('/es/alojamientos/');
        expect(response.headers.get('vary')).toBeNull();
    });

    it('does not vary or redirect a URL that names its language', async () => {
        const response = await request({
            pathname: '/pt/',
            headers: { cookie: 'preferred_locale=en', 'accept-language': 'es' }
        });
        expect(response.status).toBe(200);
        // `Accept` is the Markdown negotiation (HOS-962), not the language.
        expect(response.headers.get('vary') ?? '').not.toMatch(/Accept-Language|Cookie/);
    });

    describe('session-reading pages', () => {
        it('moves an account to its saved language, query kept (AC-10)', async () => {
            signInWith('es');
            const response = await request({ pathname: '/pt/mi-cuenta/comercio/?vertical=venue' });
            expect(response.status).toBe(302);
            expect(response.headers.get('location')).toBe('/es/mi-cuenta/comercio/?vertical=venue');
            expect(response.headers.get('cache-control')).toBe('private, no-store');
        });

        it.each([
            ['the saved language', '/es/publicar/', 'es', 'GET'],
            ['nothing saved', '/pt/publicar/', null, 'GET'],
            ['a form POST', '/pt/publicar/', 'es', 'POST'],
            ['the sign-in step', '/pt/auth/continuar/', 'es', 'GET'],
            ['the sign-in page', '/pt/auth/signin/', 'es', 'GET']
        ])('leaves %s alone', async (_name, pathname, languageWeb, method) => {
            signInWith(languageWeb);
            const response = await request({ pathname, method });
            expect(response.headers.get('location') ?? '').not.toMatch(/^\/es\/(auth|publicar)/);
        });

        it.each([
            'en',
            'pt'
        ])('lets a %s account open the Spanish-only pages without a loop (AC-12)', async (languageWeb) => {
            signInWith(languageWeb);
            const spanish = await request({ pathname: '/es/presentacion/' });
            expect(spanish.status).toBe(200);
            const translated = await request({ pathname: `/${languageWeb}/presentacion/` });
            expect(translated.headers.get('location')).toBe('/es/presentacion/');
        });
    });
});
