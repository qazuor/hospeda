/**
 * @file middleware-bypassed-lang-404.test.ts
 * @description Regression coverage for Sentry HOSPEDA-WEB-20 / WEB-25: bot scanners
 * request `/_profiler/` or `/api/`. Those paths skip the middleware (static-asset
 * bypass) so `locals.locale` is never set, yet Astro routes them to the
 * `[lang]` pages (lang="_profiler" / "api"). The page then crashed with
 * "Cannot read properties of undefined (reading 'critical')" and answered 500.
 * The bypass must answer 404 whenever the matched `[lang]` param is not a locale.
 */

import { describe, expect, it, vi } from 'vitest';

const { parseSessionUserMock } = vi.hoisted(() => ({
    parseSessionUserMock: vi.fn().mockResolvedValue(null)
}));

vi.mock('../src/lib/middleware-helpers', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../src/lib/middleware-helpers')>();
    return { ...actual, parseSessionUser: parseSessionUserMock };
});

import { onRequest } from '../src/middleware';

/** Runs the middleware; `downstream` simulates the `[lang]` page crashing with a 500. */
async function run({
    pathname,
    params
}: {
    readonly pathname: string;
    readonly params: Record<string, string | undefined>;
}): Promise<{ readonly response: Response; readonly nextCalled: boolean }> {
    let nextCalled = false;
    const context = {
        url: new URL(`https://hospeda.test${pathname}`),
        params,
        locals: {},
        request: { headers: new Headers() },
        isPrerendered: false,
        redirect: (target: string, status = 302) =>
            new Response(null, { status, headers: { location: target } }),
        cookies: { get: vi.fn() },
        rewrite: async () => new Response('not found', { status: 404 })
    };
    const handler = onRequest as unknown as (
        ctx: unknown,
        next: () => Promise<Response>
    ) => Promise<Response>;
    const response = await handler(context, async () => {
        nextCalled = true;
        return new Response('boom', { status: 500 });
    });
    return { response, nextCalled };
}

describe('middleware: bypassed path matched by [lang] (WEB-20/WEB-25)', () => {
    it.each([
        ['/_profiler/', '_profiler'],
        ['/api/', 'api'],
        ['/_foo/alojamientos/', '_foo']
    ])('answers 404 without rendering for %s', async (pathname, lang) => {
        const { response, nextCalled } = await run({ pathname, params: { lang } });

        expect(response.status).toBe(404);
        expect(response.headers.get('Cache-Control')).toBe('no-store');
        expect(nextCalled).toBe(false);
    });

    it('still passes through a bypassed path with no [lang] param', async () => {
        const { response, nextCalled } = await run({
            pathname: '/_astro/react.ABCDEFGH.js',
            params: {}
        });

        expect(nextCalled).toBe(true);
        expect(response.status).toBe(500);
    });

    it('still passes through a bypassed path whose [lang] param is a real locale', async () => {
        const { nextCalled } = await run({ pathname: '/_image', params: { lang: 'es' } });

        expect(nextCalled).toBe(true);
    });
});
