/**
 * @file localize-internal-href.test.ts
 * @description `localizeInternalHref` and its wiring into `sanitizeHtml` (HOS-3171).
 *
 * Owner rule: an internal link always points to the SAME locale as the page it
 * is on; the language changes only through the selector and the hreflang tags.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
    LOCALIZED_ROUTE_SEGMENTS,
    localizeInternalHref
} from '../../src/lib/localize-internal-href';
import { sanitizeHtml } from '../../src/lib/sanitize-html';
import { buildLocaleSwitchPathname } from '../../src/lib/urls';

const SITE_ORIGIN = 'https://hospeda.com.ar';

describe('localizeInternalHref', () => {
    describe('rewrites internal links to the page locale', () => {
        it('swaps a /es/ prefix for the page locale', () => {
            // Arrange
            const href = '/es/alojamientos/hotel-colon/';

            // Act
            const result = localizeInternalHref({ href, locale: 'pt', siteOrigin: SITE_ORIGIN });

            // Assert
            expect(result).toBe('/pt/alojamientos/hotel-colon/');
        });

        it('re-points an /en/ link on a /pt/ page to /pt/ (never to another translation)', () => {
            // Arrange
            const href = '/en/destinos/colon/';

            // Act
            const result = localizeInternalHref({ href, locale: 'pt', siteOrigin: SITE_ORIGIN });

            // Assert
            expect(result).toBe('/pt/destinos/colon/');
        });

        it('swaps the bare locale root (/es and /es/)', () => {
            // Arrange / Act
            const bare = localizeInternalHref({ href: '/es', locale: 'en' });
            const slashed = localizeInternalHref({ href: '/es/', locale: 'en' });

            // Assert
            expect(bare).toBe('/en');
            expect(slashed).toBe('/en/');
        });

        it('preserves query string and fragment', () => {
            // Arrange
            const href = '/es/alojamientos/?tipo=cabana&orden=precio#resultados';

            // Act
            const result = localizeInternalHref({ href, locale: 'en' });

            // Assert
            expect(result).toBe('/en/alojamientos/?tipo=cabana&orden=precio#resultados');
        });

        it('adds the locale to a prefix-less path that is a localized route', () => {
            // Arrange
            const href = '/publicaciones/guia-carnaval/?ref=nota#mapa';

            // Act
            const result = localizeInternalHref({ href, locale: 'pt' });

            // Assert
            expect(result).toBe('/pt/publicaciones/guia-carnaval/?ref=nota#mapa');
        });

        it('rewrites an absolute URL on the site origin, keeping origin, query and hash', () => {
            // Arrange
            const href = 'https://hospeda.com.ar/es/eventos/carnaval/?dia=2#horarios';

            // Act
            const result = localizeInternalHref({ href, locale: 'pt', siteOrigin: SITE_ORIGIN });

            // Assert
            expect(result).toBe('https://hospeda.com.ar/pt/eventos/carnaval/?dia=2#horarios');
        });

        it('rewrites staging and www origins even when the page runs elsewhere', () => {
            // Arrange
            const staging = 'https://staging.hospeda.com.ar/es/destinos/colon/';
            const www = 'https://www.hospeda.com.ar/es/destinos/colon/';

            // Act
            const fromStaging = localizeInternalHref({
                href: staging,
                locale: 'en',
                siteOrigin: 'http://localhost:4321'
            });
            const fromWww = localizeInternalHref({ href: www, locale: 'en', siteOrigin: '' });

            // Assert
            expect(fromStaging).toBe('https://staging.hospeda.com.ar/en/destinos/colon/');
            expect(fromWww).toBe('https://www.hospeda.com.ar/en/destinos/colon/');
        });

        it('rewrites an absolute URL on the page own origin (dev/preview hosts)', () => {
            // Arrange
            const href = 'http://localhost:4321/es/alojamientos/';

            // Act
            const result = localizeInternalHref({
                href,
                locale: 'pt',
                siteOrigin: 'http://localhost:4321/'
            });

            // Assert
            expect(result).toBe('http://localhost:4321/pt/alojamientos/');
        });

        it('rewrites a protocol-relative URL on the site origin', () => {
            // Arrange
            const href = '//hospeda.com.ar/es/planes/';

            // Act
            const result = localizeInternalHref({ href, locale: 'en' });

            // Assert
            expect(result).toBe('//hospeda.com.ar/en/planes/');
        });

        it('leaves a link already in the page locale as is', () => {
            // Arrange
            const href = '/pt/destinos/colon/';

            // Act
            const result = localizeInternalHref({ href, locale: 'pt' });

            // Assert
            expect(result).toBe(href);
        });
    });

    describe('leaves everything else untouched', () => {
        it.each([
            ['external site', 'https://example.com/es/alojamientos/'],
            ['external look-alike host', 'https://hospeda.com.ar.evil.com/es/x/'],
            ['mailto', 'mailto:hola@hospeda.com.ar'],
            ['tel', 'tel:+5493442000000'],
            ['in-page anchor', '#como-llegar'],
            ['query-only', '?page=2'],
            ['document-relative', 'otra-nota/'],
            ['dot-relative', './otra-nota/'],
            ['API path', '/api/v1/public/accommodations/'],
            ['asset path', '/_astro/app.js'],
            ['media file', '/images/es/foto.jpg'],
            ['short link', '/go/aloj-link/'],
            ['not a locale (prefix only shares letters)', '/espacios/'],
            ['locale-like segment with a suffix', '/es-ar/'],
            ['site asset on the site origin', 'https://hospeda.com.ar/favicon.ico'],
            ['empty href', '']
        ])('%s', (_label, href) => {
            // Arrange / Act
            const result = localizeInternalHref({ href, locale: 'pt', siteOrigin: SITE_ORIGIN });

            // Assert
            expect(result).toBe(href);
        });

        it('keeps "en" inside a path (eventos/en/<city>) as a path segment', () => {
            // Arrange
            const href = '/es/eventos/en/colon/';

            // Act
            const result = localizeInternalHref({ href, locale: 'pt' });

            // Assert
            expect(result).toBe('/pt/eventos/en/colon/');
        });
    });

    it('LOCALIZED_ROUTE_SEGMENTS covers every route family under src/pages/[lang]/', () => {
        // Arrange
        const langDir = join(__dirname, '../../src/pages/[lang]');
        const onDisk = readdirSync(langDir).filter((entry) =>
            statSync(join(langDir, entry)).isDirectory()
        );
        const listed: readonly string[] = LOCALIZED_ROUTE_SEGMENTS;

        // Act
        const unknown = listed.filter((segment) => !onDisk.includes(segment));
        // A family may be left out only when it is redirect-only: one index page
        // that does nothing but `Astro.redirect(...)`.
        const missingNotRedirectOnly = onDisk
            .filter((segment) => !listed.includes(segment))
            .filter((segment) => {
                const files = readdirSync(join(langDir, segment));
                if (files.length !== 1 || files[0] !== 'index.astro') return true;
                const source = readFileSync(join(langDir, segment, 'index.astro'), 'utf8');
                return !/^return Astro\.redirect\(/m.test(source);
            });

        // Assert
        expect(unknown).toEqual([]);
        expect(missingNotRedirectOnly).toEqual([]);
    });
});

describe('sanitizeHtml — locale-aware internal links (HOS-3171)', () => {
    it('re-points internal links at the page locale and leaves external ones alone', () => {
        // Arrange
        const html =
            '<p><a href="/es/destinos/colon/">Colón</a> · ' +
            '<a href="https://hospeda.com.ar/es/eventos/?mes=2#lista">eventos</a> · ' +
            '<a href="/alojamientos/">alojamientos</a> · ' +
            '<a href="https://example.com/es/">afuera</a> · ' +
            '<a href="mailto:hola@hospeda.com.ar">mail</a></p>';

        // Act
        const out = sanitizeHtml({ html, siteOrigin: SITE_ORIGIN, locale: 'pt' });

        // Assert
        expect(out).toContain('href="/pt/destinos/colon/"');
        expect(out).toContain('href="https://hospeda.com.ar/pt/eventos/?mes=2#lista"');
        expect(out).toContain('href="/pt/alojamientos/"');
        expect(out).toContain(
            'href="https://example.com/es/" target="_blank" rel="noopener noreferrer"'
        );
        expect(out).toContain('href="mailto:hola@hospeda.com.ar"');
        expect(out).not.toMatch(/href="(?:https:\/\/hospeda\.com\.ar)?\/es\//);
    });

    it('does not touch non-link URLs (images keep their src)', () => {
        // Arrange
        const html = '<img src="/es/foto.jpg" alt="x">';

        // Act
        const out = sanitizeHtml({ html, siteOrigin: SITE_ORIGIN, locale: 'en' });

        // Assert
        expect(out).toContain('src="/es/foto.jpg"');
    });

    it('keeps hrefs as authored when no locale is given (opt-in, backwards compatible)', () => {
        // Arrange
        const html = '<a href="/en/destinos/colon/">Colón</a>';

        // Act
        const out = sanitizeHtml({ html, siteOrigin: SITE_ORIGIN });

        // Assert
        expect(out).toContain('href="/en/destinos/colon/"');
    });

    it('the language selector still switches locale (it does not go through this helper)', () => {
        // Arrange / Act
        const switched = buildLocaleSwitchPathname({
            pathname: '/pt/destinos/colon/',
            locale: 'en'
        });

        // Assert
        expect(switched).toBe('/en/destinos/colon/');
    });
});
