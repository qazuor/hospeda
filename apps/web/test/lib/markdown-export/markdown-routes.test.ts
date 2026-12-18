/**
 * HOS-962 — `.md` URLs and the `Accept: text/markdown` negotiation.
 */
import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
    buildHomeMarkdownPath,
    buildMarkdownPath,
    isMarkdownTwinPath,
    MARKDOWN_ENTITY_ROUTES,
    matchDestinationHierarchyPath,
    matchMarkdownDetailPath,
    matchMarkdownHomePath,
    negotiateDestinationHierarchyRedirect,
    negotiateMarkdownRedirect,
    negotiatesOnAccept,
    prefersMarkdown
} from '@/lib/markdown-export/markdown-routes';
import { isStaticAssetRoute } from '@/lib/middleware-helpers';

const PAGES_DIR = resolve(__dirname, '../../../src/pages/[lang]');

describe('prefersMarkdown', () => {
    it.each([
        ['text/markdown', true],
        ['text/markdown, text/html;q=0.9', true],
        ['text/html;q=0.5, text/markdown;q=0.8', true],
        ['TEXT/MARKDOWN', true]
    ])('selects Markdown for %s', (accept, expected) => {
        expect(prefersMarkdown({ accept })).toBe(expected);
    });

    it.each([
        // Real browser headers: never Markdown.
        ['text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8'],
        ['*/*'],
        ['text/*'],
        // A tie keeps HTML.
        ['text/html, text/markdown'],
        ['text/markdown;q=0'],
        ['application/json']
    ])('keeps HTML for %s', (accept) => {
        expect(prefersMarkdown({ accept })).toBe(false);
    });

    it('keeps HTML without an Accept header', () => {
        expect(prefersMarkdown({ accept: null })).toBe(false);
    });
});

describe('matchMarkdownDetailPath', () => {
    it.each([
        ['/es/alojamientos/casa-del-rio/', 'accommodation', 'es', 'casa-del-rio'],
        ['/en/comer-y-salir/parrilla/', 'venue', 'en', 'parrilla'],
        ['/pt/experiencias/kayak/', 'experience', 'pt', 'kayak'],
        ['/es/destinos/colon/', 'destination', 'es', 'colon'],
        ['/es/eventos/fiesta/', 'event', 'es', 'fiesta'],
        ['/es/publicaciones/guia/', 'post', 'es', 'guia']
    ])('matches %s', (path, entityType, locale, slug) => {
        expect(matchMarkdownDetailPath({ path })).toEqual({ entityType, locale, slug });
    });

    it.each([
        '/es/alojamientos/',
        '/es/alojamientos/mapa/',
        '/es/alojamientos/comparar/',
        '/es/destinos/entre-rios/colon/',
        '/es/eventos/agenda/',
        '/fr/alojamientos/casa/',
        '/es/mi-cuenta/perfil/',
        '/es/alojamientos/casa',
        '/es/alojamientos/casa.md'
    ])('does not match %s', (path) => {
        expect(matchMarkdownDetailPath({ path })).toBeNull();
    });

    it('keeps each reserved list equal to the static siblings in src/pages', () => {
        for (const { segment, reserved } of Object.values(MARKDOWN_ENTITY_ROUTES)) {
            const staticSiblings = readdirSync(resolve(PAGES_DIR, segment))
                .filter((entry) => !entry.startsWith('[') && entry !== 'index.astro')
                .filter((entry) => !entry.endsWith('.xml.ts'))
                .map((entry) => entry.replace(/\.astro$/, ''))
                .sort();
            expect([...reserved].sort(), segment).toEqual(staticSiblings);
        }
    });
});

describe('buildMarkdownPath', () => {
    it('encodes the slug and keeps the locale', () => {
        expect(buildMarkdownPath({ entityType: 'post', locale: 'pt', slug: 'año nuevo' })).toBe(
            '/pt/publicaciones/a%C3%B1o%20nuevo.md'
        );
    });
});

describe('negotiateMarkdownRedirect', () => {
    it('answers a non-storable 303 to the .md, with Vary: Accept', () => {
        const response = negotiateMarkdownRedirect({
            method: 'GET',
            path: '/es/alojamientos/casa-del-rio/',
            accept: 'text/markdown'
        });

        expect(response?.status).toBe(303);
        expect(response?.headers.get('Location')).toBe('/es/alojamientos/casa-del-rio.md');
        expect(response?.headers.get('Vary')).toBe('Accept');
        expect(response?.headers.get('Cache-Control')).toBe('private, no-store');
    });

    it('does nothing for a browser, a non-detail page or a POST', () => {
        const browser =
            'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8';
        expect(
            negotiateMarkdownRedirect({
                method: 'GET',
                path: '/es/alojamientos/casa/',
                accept: browser
            })
        ).toBeNull();
        expect(
            negotiateMarkdownRedirect({
                method: 'GET',
                path: '/es/mi-cuenta/',
                accept: 'text/markdown'
            })
        ).toBeNull();
        expect(
            negotiateMarkdownRedirect({
                method: 'POST',
                path: '/es/alojamientos/casa/',
                accept: 'text/markdown'
            })
        ).toBeNull();
    });
});

describe('isMarkdownTwinPath', () => {
    it.each([
        '/es/alojamientos/casa-del-rio.md',
        '/en/comer-y-salir/parrilla.md',
        '/pt/experiencias/kayak-2.md',
        '/es/destinos/colon.md',
        '/es/eventos/fiesta.md',
        '/es/publicaciones/guia.md'
    ])('matches the twin %s', (path) => {
        expect(isMarkdownTwinPath({ path })).toBe(true);
    });

    it.each([
        '/es/mi-cuenta/x.md',
        '/es/auth/signin.md',
        '/es/alojamientos/casa/x.md',
        '/fr/alojamientos/casa.md',
        '/es/alojamientos/Casa.md',
        '/es/alojamientos/casa.md/',
        '/es/alojamientos/.md',
        '/es/alojamientos/casa.mdx',
        '/x/es/alojamientos/casa.md'
    ])('does not match %s', (path) => {
        expect(isMarkdownTwinPath({ path })).toBe(false);
    });
});

describe('the locale home (HOS-3146)', () => {
    it.each([
        ['/es/', 'es'],
        ['/en/', 'en'],
        ['/pt/', 'pt']
    ])('matches the home %s', (path, locale) => {
        expect(matchMarkdownHomePath({ path })).toBe(locale);
    });

    it.each([
        '/',
        '/fr/',
        '/es',
        '/es/alojamientos/',
        '/es/index.md'
    ])('does not match %s', (path) => {
        expect(matchMarkdownHomePath({ path })).toBeNull();
    });

    it('builds the home twin path', () => {
        expect(buildHomeMarkdownPath({ locale: 'pt' })).toBe('/pt/index.md');
    });

    it.each(['/es/index.md', '/en/index.md', '/pt/index.md'])('treats %s as a twin', (path) => {
        expect(isMarkdownTwinPath({ path })).toBe(true);
    });

    it.each([
        '/fr/index.md',
        '/index.md',
        '/es/index.md/',
        '/es/mi-cuenta/index.md'
    ])('does not treat %s as a twin', (path) => {
        expect(isMarkdownTwinPath({ path })).toBe(false);
    });

    it('answers an agent on the home a non-storable 303 to its twin, with Vary: Accept', () => {
        // Act
        const response = negotiateMarkdownRedirect({
            method: 'GET',
            path: '/en/',
            accept: 'text/markdown'
        });

        // Assert
        expect(response?.status).toBe(303);
        expect(response?.headers.get('Location')).toBe('/en/index.md');
        expect(response?.headers.get('Vary')).toBe('Accept');
        expect(response?.headers.get('Cache-Control')).toBe('private, no-store');
    });

    it('leaves the home to a browser', () => {
        expect(
            negotiateMarkdownRedirect({
                method: 'GET',
                path: '/es/',
                accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
            })
        ).toBeNull();
    });
});

describe('negotiatesOnAccept (Vary: Accept on the HTML)', () => {
    it.each([
        '/es/alojamientos/casa-del-rio/',
        '/es/destinos/entre-rios/colon/',
        '/es/',
        '/en/',
        '/pt/'
    ])('is true for %s', (path) => {
        expect(negotiatesOnAccept({ path })).toBe(true);
    });

    it.each([
        '/',
        '/fr/',
        '/es/alojamientos/',
        '/es/mi-cuenta/',
        '/es/index.md'
    ])('is false for %s', (path) => {
        expect(negotiatesOnAccept({ path })).toBe(false);
    });
});

describe('isStaticAssetRoute never bypasses .md (security review, HOS-962)', () => {
    it.each([
        '/es/mi-cuenta/x.md',
        '/es/alojamientos/casa-del-rio.md',
        '/README.md'
    ])('runs the middleware for %s', (path) => {
        expect(isStaticAssetRoute({ path })).toBe(false);
    });
});

describe('hierarchical destination URLs (review round 1, point 2)', () => {
    it.each([
        ['/es/destinos/entre-rios/colon/', 'es', '/entre-rios/colon'],
        [
            '/pt/destinos/entre-rios/departamento-colon/colon/',
            'pt',
            '/entre-rios/departamento-colon/colon'
        ]
    ])('matches %s', (path, locale, apiPath) => {
        expect(matchDestinationHierarchyPath({ path })).toEqual({ locale, path: apiPath });
    });

    it.each([
        '/es/destinos/colon/',
        '/es/destinos/atraccion/termas/',
        '/es/destinos/lugar/x/',
        '/es/destinos/entre-rios/page/2/',
        '/fr/destinos/entre-rios/colon/',
        '/es/destinos/entre-rios/colon',
        '/es/alojamientos/entre-rios/colon/'
    ])('does not match %s', (path) => {
        expect(matchDestinationHierarchyPath({ path })).toBeNull();
    });

    it('resolves the path with getByPath and answers a non-storable 303 to the slug twin', async () => {
        // Arrange
        const resolvePath = vi.fn(async () => ({ ok: true, data: { slug: 'colon', id: 'd1' } }));

        // Act
        const response = await negotiateDestinationHierarchyRedirect({
            method: 'GET',
            path: '/en/destinos/entre-rios/colon/',
            accept: 'text/markdown',
            resolvePath
        });

        // Assert
        expect(resolvePath).toHaveBeenCalledWith({ path: '/entre-rios/colon' });
        expect(response?.status).toBe(303);
        expect(response?.headers.get('Location')).toBe('/en/destinos/colon.md');
        expect(response?.headers.get('Vary')).toBe('Accept');
        expect(response?.headers.get('Cache-Control')).toBe('private, no-store');
    });

    it('never calls the API for a browser, and falls through when the path does not resolve', async () => {
        const browser = vi.fn();
        const unresolved = vi.fn(async () => ({ ok: false }));

        const forBrowser = await negotiateDestinationHierarchyRedirect({
            method: 'GET',
            path: '/es/destinos/entre-rios/colon/',
            accept: 'text/html,*/*;q=0.8',
            resolvePath: browser
        });
        const forMissing = await negotiateDestinationHierarchyRedirect({
            method: 'GET',
            path: '/es/destinos/entre-rios/nada/',
            accept: 'text/markdown',
            resolvePath: unresolved
        });

        expect(forBrowser).toBeNull();
        expect(browser).not.toHaveBeenCalled();
        expect(forMissing).toBeNull();
    });
});
