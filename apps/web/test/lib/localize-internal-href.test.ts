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
const LANG_DIR = join(__dirname, '../../src/pages/[lang]');

/** The route families (first path segments) under `src/pages/[lang]/`. */
function routeFamiliesOnDisk(): string[] {
    return readdirSync(LANG_DIR).filter((entry) => statSync(join(LANG_DIR, entry)).isDirectory());
}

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

        it('turns a staging link into a relative path (prod never sends readers to staging)', () => {
            // Arrange
            const staging = 'https://staging.hospeda.com.ar/es/destinos/colon/?x=1#mapa';

            // Act
            const result = localizeInternalHref({
                href: staging,
                locale: 'en',
                siteOrigin: SITE_ORIGIN
            });

            // Assert
            expect(result).toBe('/en/destinos/colon/?x=1#mapa');
        });

        it('keeps www and http production links absolute, changing only the locale', () => {
            // Arrange
            const www = 'https://www.hospeda.com.ar/es/destinos/colon/';
            const plainHttp = 'http://hospeda.com.ar/es/destinos/colon/';
            const httpWww = 'http://www.hospeda.com.ar/es/planes/';

            // Act
            const fromWww = localizeInternalHref({ href: www, locale: 'en', siteOrigin: '' });
            const fromHttp = localizeInternalHref({ href: plainHttp, locale: 'pt' });
            const fromHttpWww = localizeInternalHref({ href: httpWww, locale: 'pt' });

            // Assert
            expect(fromWww).toBe('https://www.hospeda.com.ar/en/destinos/colon/');
            expect(fromHttp).toBe('http://hospeda.com.ar/pt/destinos/colon/');
            expect(fromHttpWww).toBe('http://www.hospeda.com.ar/pt/planes/');
        });

        it('treats http staging as staging too (relative)', () => {
            // Arrange / Act
            const result = localizeInternalHref({
                href: 'http://staging.hospeda.com.ar/pt/eventos/',
                locale: 'es'
            });

            // Assert
            expect(result).toBe('/es/eventos/');
        });

        it('matches the locale prefix case-insensitively', () => {
            // Arrange / Act
            const upper = localizeInternalHref({ href: '/ES/alojamientos/', locale: 'pt' });
            const mixed = localizeInternalHref({ href: '/En', locale: 'pt' });

            // Assert
            expect(upper).toBe('/pt/alojamientos/');
            expect(mixed).toBe('/pt');
        });

        it('drops surrounding whitespace when it rewrites', () => {
            // Arrange / Act
            const result = localizeInternalHref({ href: '\t /es/destinos/ ', locale: 'en' });

            // Assert
            expect(result).toBe('/en/destinos/');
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

    it('LOCALIZED_ROUTE_SEGMENTS equals the route families under src/pages/[lang]/', () => {
        // Arrange
        const onDisk = routeFamiliesOnDisk().sort();

        // Act
        const derived = [...LOCALIZED_ROUTE_SEGMENTS].sort();

        // Assert
        expect(derived).toEqual(onDisk);
    });

    it('localizes a prefix-less link to a redirect-only family (no 301 through Spanish)', () => {
        // Arrange — found on disk, so this file never spells a retired word.
        const redirectOnly = routeFamiliesOnDisk().filter((segment) => {
            const files = readdirSync(join(LANG_DIR, segment));
            if (files.length !== 1 || files[0] !== 'index.astro') return false;
            const source = readFileSync(join(LANG_DIR, segment, 'index.astro'), 'utf8');
            return /^return Astro\.redirect\(/m.test(source);
        });

        // Act
        const results = redirectOnly.map((segment) =>
            localizeInternalHref({ href: `/${segment}/?a=1`, locale: 'pt' })
        );

        // Assert
        expect(redirectOnly.length).toBeGreaterThan(0);
        expect(results).toEqual(redirectOnly.map((segment) => `/pt/${segment}/?a=1`));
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

describe('sanitizeHtml — locale rewrite cannot be turned into an open redirect (HOS-3171)', () => {
    /** Renders one link on a /pt/ page and returns the sanitized `<a ...>` tag. */
    function renderLink({ href }: { readonly href: string }): string {
        const out = sanitizeHtml({
            html: `<a href="${href}">x</a>`,
            siteOrigin: SITE_ORIGIN,
            locale: 'pt'
        });
        return out.match(/<a[^>]*>/)?.[0] ?? '';
    }

    it.each([
        ['userinfo trick', 'https://hospeda.com.ar@evil.com/es/x'],
        ['protocol-relative foreign host', '//evil.com/es/x'],
        ['look-alike host', 'https://hospeda.com.ar.evil.com/es/x']
    ])('%s stays foreign, untouched and opens in a new tab', (_label, href) => {
        // Arrange / Act
        const tag = renderLink({ href });

        // Assert
        expect(tag).toContain(`href="${href}"`);
        expect(tag).toContain('target="_blank"');
        expect(tag).not.toContain('/pt/');
    });

    it('backslash path (browsers read /\\ as //) is not rewritten into a localized path', () => {
        // Arrange
        const href = '/\\evil.com';

        // Act
        const tag = renderLink({ href });

        // Assert
        expect(tag).toContain(`href="${href}"`);
        expect(tag).toContain('target="_blank"');
        expect(tag).not.toContain('/pt/');
    });

    it('a double slash after the locale stays a same-origin path, never protocol-relative', () => {
        // Arrange / Act
        const tag = renderLink({ href: '/es//evil.com' });

        // Assert
        expect(tag).toContain('href="/pt//evil.com"');
        expect(tag).not.toMatch(/href="\/\//);
    });

    it('a staging link with a double slash after the locale becomes a path, never //host', () => {
        // Arrange / Act
        const tag = renderLink({ href: 'https://staging.hospeda.com.ar/es//evil.com/' });

        // Assert
        expect(tag).toContain('href="/pt//evil.com/"');
        expect(tag).not.toMatch(/href="\/\//);
    });

    it.each([
        ['javascript: URL', 'javascript:alert(1)'],
        ['javascript: URL behind whitespace', ' \tjavascript:alert(1)']
    ])('%s is still stripped (the rewritten href is re-validated)', (_label, href) => {
        // Arrange / Act
        const tag = renderLink({ href });

        // Assert
        expect(tag).not.toContain('javascript');
        expect(tag).not.toContain('/pt/');
    });

    it('leading whitespace and tab around an internal link do not stop the rewrite', () => {
        // Arrange / Act
        const tag = renderLink({ href: ' \t/es/destinos/colon/' });

        // Assert
        expect(tag).toContain('href="/pt/destinos/colon/"');
    });
});
