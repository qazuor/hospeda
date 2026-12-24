/**
 * @file listing-preview.test.ts
 * @description The web side of a listing preview link (HOS-354): route answer, headers
 * and cache refusal.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const { view } = vi.hoisted(() => ({ view: vi.fn() }));
vi.mock('@/lib/api/endpoints-listing-preview', () => ({ listingPreviewApi: { view } }));

import { applyCacheHeaders } from '@/lib/cache/response-cache';
import { readDetailOrPreview, renderListingPreview } from '@/lib/listing-preview/listing-preview';
import {
    applyListingPreviewHeaders,
    isListingPreviewPath
} from '@/lib/listing-preview/listing-preview-headers';
import {
    buildListingPreviewUrl,
    isPreviewableStatus
} from '@/lib/listing-preview/listing-preview-url';

const PREVIEW = { status: 'preview', vertical: 'venue', slug: 'mi-bar', listing: { id: '1' } };

function createContext(search = '?t=TOKEN') {
    return {
        locals: { locale: 'es', cacheTags: new Set<string>() } as unknown as App.Locals,
        url: new URL(`https://hospeda.test/es/comer-y-salir/viejo/preview/${search}`),
        rewrite: vi.fn(async (path: string) => new Response(`rewrite ${path}`)),
        redirect: vi.fn(
            (path: string, status = 302) =>
                new Response(null, { status, headers: { location: path } })
        )
    };
}
const render = (context: ReturnType<typeof createContext>) =>
    renderListingPreview({ context: context as never, vertical: 'venue' });

describe('renderListingPreview', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('renders the real detail page with the listing the link points to', async () => {
        view.mockResolvedValue({ ok: true, data: PREVIEW });
        const context = createContext();

        await render(context);

        expect(view).toHaveBeenCalledWith({ token: 'TOKEN' });
        expect(context.rewrite).toHaveBeenCalledWith('/es/comer-y-salir/mi-bar/');
        expect(context.locals.listingPreview).toBe(PREVIEW);
    });

    it('sends the reader to the public page once it is published', async () => {
        view.mockResolvedValue({
            ok: true,
            data: { status: 'published', vertical: 'venue', slug: 'mi-bar' }
        });
        const context = createContext();

        const response = await render(context);

        expect(response.status).toBe(302);
        expect(response.headers.get('location')).toBe('/es/comer-y-salir/mi-bar/');
        expect(context.locals.listingPreview).toBeUndefined();
    });

    it.each([
        ['no token', '', { ok: true, data: PREVIEW }],
        ['a dead token', '?t=x', { ok: false, error: { status: 404, message: '' } }],
        ['another vertical', '?t=x', { ok: true, data: { ...PREVIEW, vertical: 'experience' } }]
    ])('answers 404 for %s', async (_name, search, answer) => {
        view.mockResolvedValue(answer);
        const context = createContext(search);

        expect((await render(context)).status).toBe(404);
        expect(context.rewrite).not.toHaveBeenCalled();
        expect(context.locals.listingPreview).toBeUndefined();
    });

    it.each([
        0, 429, 500, 503
    ])('answers 503, not a dead link, when the API fails with %s', async (status) => {
        view.mockResolvedValue({ ok: false, error: { status, message: '' } });
        const context = createContext('?t=x');

        expect((await render(context)).status).toBe(503);
        expect(context.rewrite).not.toHaveBeenCalled();
    });
});

describe('readDetailOrPreview', () => {
    const read = vi.fn(async () => ({ ok: true as const, data: { id: 'public' } }));
    beforeEach(() => {
        read.mockClear();
    });

    it('reads the public API outside a preview', async () => {
        const locals = {} as App.Locals;
        const result = await readDetailOrPreview({ locals, vertical: 'venue', read });
        expect(result).toEqual({ ok: true, data: { id: 'public' } });
    });

    it('uses the previewed listing without calling the public API', async () => {
        const locals = { listingPreview: PREVIEW } as unknown as App.Locals;
        const result = await readDetailOrPreview({ locals, vertical: 'venue', read });
        expect(result).toEqual({ ok: true, data: { id: '1' } });
        expect(read).not.toHaveBeenCalled();
    });
});

describe('privacy of the response', () => {
    it.each([
        ['/es/alojamientos/casa/preview/', true],
        ['/en/comer-y-salir/bar/preview', true],
        ['/pt/experiencias/paseo/preview/', true],
        ['/es/alojamientos/casa/', false],
        ['/es/alojamientos/preview/', false],
        ['/es/eventos/fiesta/preview/', false]
    ])('%s is a preview path: %s', (path, expected) => {
        expect(isListingPreviewPath({ path })).toBe(expected);
    });

    it('replaces whatever the detail page declared', () => {
        const headers = new Headers({
            'Cache-Control': 'public, s-maxage=3600',
            'Cache-Tag': 'venue-1',
            'Referrer-Policy': 'strict-origin'
        });

        applyListingPreviewHeaders({ headers });

        expect(Object.fromEntries(headers)).toEqual({
            'cache-control': 'private, no-store',
            'referrer-policy': 'no-referrer',
            'x-robots-tag': 'noindex, nofollow'
        });
    });

    it('never declares a preview cacheable nor registers its tags', () => {
        const { locals } = createContext();
        locals.listingPreview = PREVIEW as never;
        const headers = new Headers();

        const applied = applyCacheHeaders({
            headers,
            locals,
            cacheable: true,
            cacheClass: 'catalog',
            tags: ['list-accom']
        });

        expect(applied.cacheable).toBe(false);
        expect(headers.get('Cache-Control')).toContain('private');
        expect(locals.cacheTags.size).toBe(0);
    });
});

describe('preview link address', () => {
    it('ends in /preview/, which the Cloudflare cache rules exclude', () => {
        const url = new URL(
            buildListingPreviewUrl({
                origin: 'https://hospeda.test',
                vertical: 'accommodation',
                locale: 'es',
                slug: 'casa',
                token: 'TOKEN'
            })
        );
        expect(url.pathname).toBe('/es/alojamientos/casa/preview/');
        expect(isListingPreviewPath({ path: url.pathname })).toBe(true);
        expect(url.searchParams.get('t')).toBe('TOKEN');
    });

    it.each([
        ['DRAFT', true],
        ['UNPUBLISHED_BY_BILLING', true],
        ['ARCHIVED', true],
        ['PUBLISHED', false],
        ['MODERATED', false],
        ['PURGED', false],
        [undefined, false]
    ])('offers a link for %s: %s', (status, expected) => {
        expect(isPreviewableStatus({ status })).toBe(expected);
    });
});
