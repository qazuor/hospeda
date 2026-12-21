/**
 * @file middleware-presentacion-es-only.test.ts
 * @description HOS-3172: the `/presentacion/*` sales pages exist only in
 * Spanish. `/en/presentacion/*` and `/pt/presentacion/*` answer 301 to the
 * same path under `/es/`, query string kept, in ONE hop (a slashless URL or a
 * retired alias included). Drives the REAL `onRequest`.
 */

import { describe, expect, it, vi } from 'vitest';

const { parseSessionUserMock } = vi.hoisted(() => ({
    parseSessionUserMock: vi.fn().mockResolvedValue(null)
}));

vi.mock('../src/lib/middleware-helpers', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../src/lib/middleware-helpers')>();
    return { ...actual, parseSessionUser: parseSessionUserMock };
});

import { RETIRED_VENUE_URL_PREFIXES } from '../src/lib/legacy-redirects';
import { onRequest } from '../src/middleware';

/** Minimal Astro APIContext double for the redirect paths exercised here. */
function createContext({ pathname }: { readonly pathname: string }) {
    return {
        url: new URL(`https://hospeda.test${pathname}`),
        locals: {} as Record<string, unknown>,
        isPrerendered: false,
        request: { headers: new Headers() },
        redirect: vi.fn(
            (url: string, status = 302) =>
                new Response(null, { status, headers: { location: url } })
        ),
        rewrite: vi.fn(),
        cookies: { get: vi.fn() }
    };
}

describe('middleware — /presentacion/ is Spanish only (HOS-3172)', () => {
    it.each([
        ['/en/presentacion/', '/es/presentacion/'],
        ['/pt/presentacion/', '/es/presentacion/'],
        ['/en/presentacion/aliados/', '/es/presentacion/aliados/'],
        ['/pt/presentacion/comer-y-salir/', '/es/presentacion/comer-y-salir/']
    ])('301-redirects %s to %s', async (pathname, expected) => {
        // Arrange
        const context = createContext({ pathname });
        const next = vi.fn().mockResolvedValue(new Response('ok'));

        // Act
        const response = await onRequest(context as never, next);

        // Assert
        expect(response?.status).toBe(301);
        expect(response?.headers.get('location')).toBe(expected);
        expect(next).not.toHaveBeenCalled();
    });

    it.each([
        [
            '/en/presentacion/alojamientos/?utm_source=wa&x=1',
            '/es/presentacion/alojamientos/?utm_source=wa&x=1'
        ],
        ['/pt/presentacion/?utm_source=ig', '/es/presentacion/?utm_source=ig']
    ])('keeps the query string: %s', async (pathname, expected) => {
        const context = createContext({ pathname });

        const response = await onRequest(context as never, vi.fn());

        expect(response?.status).toBe(301);
        expect(response?.headers.get('location')).toBe(expected);
        // Same rule as every query-carrying middleware redirect (HOS-2359 OD-6).
        expect(response?.headers.get('cache-control')).toBe('no-store');
    });

    it('resolves a slashless en URL in ONE hop', async () => {
        const context = createContext({ pathname: '/en/presentacion/editores?utm_source=x' });

        const response = await onRequest(context as never, vi.fn());

        expect(context.redirect).toHaveBeenCalledTimes(1);
        expect(response?.status).toBe(301);
        expect(response?.headers.get('location')).toBe('/es/presentacion/editores/?utm_source=x');
    });

    it('composes with the retired venue alias in ONE hop', async () => {
        const context = createContext({ pathname: `/pt${RETIRED_VENUE_URL_PREFIXES[2]}/` });

        const response = await onRequest(context as never, vi.fn());

        expect(response?.status).toBe(301);
        expect(response?.headers.get('location')).toBe('/es/presentacion/comer-y-salir/');
    });

    it('does not redirect the Spanish page', async () => {
        const context = createContext({ pathname: '/es/presentacion/aliados/' });
        const next = vi.fn().mockResolvedValue(new Response('ok'));

        await onRequest(context as never, next);

        expect(context.redirect).not.toHaveBeenCalled();
        expect(next).toHaveBeenCalled();
    });

    it('does not touch other en pages', async () => {
        const context = createContext({ pathname: '/en/alojamientos/' });
        const next = vi.fn().mockResolvedValue(new Response('ok'));

        await onRequest(context as never, next);

        expect(context.redirect).not.toHaveBeenCalled();
    });
});
