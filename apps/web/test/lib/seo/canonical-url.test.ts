/**
 * @file canonical-url.test.ts
 * @description Regression tests for HOS-3078: JSON-LD URLs must be absolute,
 * on the public origin, with no localhost, query string or double slash.
 */
import { describe, expect, it } from 'vitest';
import { buildCanonicalUrl, buildSiteOrigin } from '../../../src/lib/seo/canonical-url';

const SITE = 'https://hospeda.com.ar';

describe('buildCanonicalUrl', () => {
    it('makes a relative path absolute on the public origin', () => {
        expect(buildCanonicalUrl({ path: '/es/experiencias/x/', siteUrl: SITE })).toBe(
            'https://hospeda.com.ar/es/experiencias/x/'
        );
    });

    it('replaces a localhost origin (what Astro.url.href carries behind the proxy)', () => {
        const result = buildCanonicalUrl({
            path: 'http://localhost:4321/es/alojamientos/hotel/?checkIn=2026-01-01',
            siteUrl: SITE
        });
        expect(result).toBe('https://hospeda.com.ar/es/alojamientos/hotel/');
        expect(result).not.toContain('localhost');
    });

    it('drops query string and fragment', () => {
        expect(buildCanonicalUrl({ path: '/es/x/?a=1#b', siteUrl: SITE })).toBe(
            'https://hospeda.com.ar/es/x/'
        );
    });

    it('does not double the slash when the site URL has a trailing slash (Astro.site)', () => {
        expect(
            buildCanonicalUrl({ path: '/es/destinos/x/', siteUrl: 'https://hospeda.com.ar/' })
        ).toBe('https://hospeda.com.ar/es/destinos/x/');
    });

    it('collapses a double slash inside the path', () => {
        const result = buildCanonicalUrl({ path: '//es//destinos/x/', siteUrl: SITE });
        expect(result).toBe('https://hospeda.com.ar/es/destinos/x/');
        expect(new URL(result).pathname).not.toContain('//');
    });

    it('accepts a path without a leading slash', () => {
        expect(buildCanonicalUrl({ path: 'es/x/', siteUrl: SITE })).toBe(
            'https://hospeda.com.ar/es/x/'
        );
    });
});

describe('buildSiteOrigin', () => {
    it('returns the origin without a trailing slash', () => {
        expect(buildSiteOrigin({ siteUrl: 'https://hospeda.com.ar/' })).toBe(
            'https://hospeda.com.ar'
        );
    });
});
