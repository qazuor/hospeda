/**
 * @file listing-badge.test.ts
 * @description HOS-3095: the «Encontranos en Hospeda» badge snippet — canonical
 * target, UTM attribution, attribute escaping, variants and the dofollow rule.
 */
import { describe, expect, it } from 'vitest';
import {
    buildListingBadgeImagePath,
    buildListingBadgeImageUrl,
    buildListingBadgePagePath,
    buildListingBadgePngFilename,
    buildListingBadgePngPath,
    buildListingBadgeSnippet,
    buildListingBadgeTargetUrl,
    escapeHtmlAttribute,
    LISTING_BADGE_SIZE_IDS,
    LISTING_BADGE_SIZES,
    LISTING_BADGE_TEXT,
    LISTING_BADGE_THEMES
} from '@/lib/badge/listing-badge';
import { buildListingCanonicalUrl } from '@/lib/badge/listing-badge-canonical';

const SITE_URL = 'https://hospeda.com.ar';
const LISTING_URL = 'https://hospeda.com.ar/es/alojamientos/casa-del-rio/';

/**
 * The whole shape a snippet may have: one anchor holding one image, every
 * attribute double-quoted and free of quotes and angle brackets. A value that
 * escaped its attribute would break this match.
 */
const SNIPPET_SHAPE =
    /^<a href="([^"<>]*)" title="([^"<>]*)"><img src="([^"<>]*)" alt="([^"<>]*)" lang="es" width="(\d+)" height="(\d+)" loading="lazy" style="border:0"><\/a>$/;

/** Decodes the entities `escapeHtmlAttribute` produces. */
function decode(value: string): string {
    return value
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&');
}

/** Parses a snippet into its decoded attributes, failing on any other shape. */
function parseSnippet(snippet: string) {
    const match = SNIPPET_SHAPE.exec(snippet);
    if (!match) throw new Error(`unexpected snippet shape: ${snippet}`);
    const [, href = '', title = '', src = '', alt = '', width = '', height = ''] = match;
    return {
        href: decode(href),
        title: decode(title),
        src: decode(src),
        alt: decode(alt),
        width: Number(width),
        height: Number(height)
    };
}

describe('buildListingCanonicalUrl', () => {
    it.each([
        ['accommodation', 'https://hospeda.com.ar/es/alojamientos/x/'],
        ['venue', 'https://hospeda.com.ar/es/comer-y-salir/x/'],
        ['experience', 'https://hospeda.com.ar/es/experiencias/x/']
    ] as const)('points a %s at its Spanish canonical page', (vertical, expected) => {
        // Arrange + Act
        const url = buildListingCanonicalUrl({ siteUrl: SITE_URL, vertical, slug: 'x' });
        // Assert
        expect(url).toBe(expected);
    });

    it('uses the configured origin, tolerating a trailing slash', () => {
        expect(
            buildListingCanonicalUrl({
                siteUrl: 'https://staging.hospeda.com.ar/',
                vertical: 'venue',
                slug: 'la-parrilla'
            })
        ).toBe('https://staging.hospeda.com.ar/es/comer-y-salir/la-parrilla/');
    });

    it('encodes the slug so it cannot leave its segment', () => {
        expect(
            buildListingCanonicalUrl({ siteUrl: SITE_URL, vertical: 'venue', slug: '../a?b' })
        ).toBe('https://hospeda.com.ar/es/comer-y-salir/..%2Fa%3Fb/');
    });
});

describe('buildListingBadgeTargetUrl', () => {
    it('appends the badge UTM parameters and the variant as utm_content', () => {
        // Act
        const url = new URL(
            buildListingBadgeTargetUrl({
                listingUrl: LISTING_URL,
                variant: { theme: 'dark', size: 'sm' }
            })
        );
        // Assert
        expect(`${url.origin}${url.pathname}`).toBe(LISTING_URL);
        expect(Object.fromEntries(url.searchParams)).toEqual({
            utm_source: 'badge',
            utm_medium: 'referral',
            utm_campaign: 'hospeda-badge',
            utm_content: 'dark-sm'
        });
    });

    it('drops a query and fragment already on the listing URL', () => {
        const url = buildListingBadgeTargetUrl({
            listingUrl: `${LISTING_URL}?ref=x#fotos`,
            variant: { theme: 'light', size: 'md' }
        });
        expect(url).not.toContain('ref=x');
        expect(url).not.toContain('#fotos');
    });
});

describe('buildListingBadgeSnippet', () => {
    it('is one dofollow link to the canonical page, without rel or target', () => {
        // Act
        const snippet = buildListingBadgeSnippet({
            siteUrl: SITE_URL,
            listingUrl: LISTING_URL,
            variant: { theme: 'light', size: 'md' }
        });
        const parsed = parseSnippet(snippet);
        // Assert
        expect(snippet).not.toMatch(/nofollow|sponsored|ugc|\brel=|target=|<script/i);
        expect(parsed.href).toBe(
            buildListingBadgeTargetUrl({
                listingUrl: LISTING_URL,
                variant: { theme: 'light', size: 'md' }
            })
        );
        expect(snippet).not.toContain('\n');
    });

    it('wraps the absolute badge image with its alt text and intrinsic size', () => {
        const parsed = parseSnippet(
            buildListingBadgeSnippet({
                siteUrl: SITE_URL,
                listingUrl: LISTING_URL,
                variant: { theme: 'dark', size: 'lg' }
            })
        );
        expect(parsed.src).toBe('https://hospeda.com.ar/badge/hospeda-badge-dark-lg.svg');
        expect(parsed.alt).toBe(LISTING_BADGE_TEXT);
        expect(parsed.title).toBe(LISTING_BADGE_TEXT);
        expect(parsed.width).toBe(LISTING_BADGE_SIZES.lg.width);
        expect(parsed.height).toBe(LISTING_BADGE_SIZES.lg.height);
    });

    it('escapes the ampersands between UTM parameters in the href attribute', () => {
        const snippet = buildListingBadgeSnippet({
            siteUrl: SITE_URL,
            listingUrl: LISTING_URL,
            variant: { theme: 'light', size: 'sm' }
        });
        expect(snippet).toContain('utm_source=badge&amp;utm_medium=referral');
        expect(snippet).not.toMatch(/&(?!amp;)/);
    });

    it('keeps a hostile listing URL inside the href as percent-encoded data', () => {
        // Arrange: a URL whose path carries a quote and markup.
        const hostile = `https://hospeda.com.ar/es/alojamientos/"><script>alert(1)</script>/`;
        // Act
        const snippet = buildListingBadgeSnippet({
            siteUrl: SITE_URL,
            listingUrl: hostile,
            variant: { theme: 'light', size: 'md' }
        });
        // Assert: still exactly one link holding one image. The URL parser
        // percent-encodes the hostile characters before attribute escaping is
        // reached (that layer is covered by the escapeHtmlAttribute tests).
        expect(() => parseSnippet(snippet)).not.toThrow();
        expect(snippet).not.toContain('<script');
        expect(parseSnippet(snippet).href).toContain('%22%3E%3Cscript%3E');
    });

    it.each(
        LISTING_BADGE_THEMES.flatMap((theme) =>
            LISTING_BADGE_SIZE_IDS.map((size) => [theme, size] as const)
        )
    )('builds the %s/%s variant with its own image and utm_content', (theme, size) => {
        const parsed = parseSnippet(
            buildListingBadgeSnippet({
                siteUrl: SITE_URL,
                listingUrl: LISTING_URL,
                variant: { theme, size }
            })
        );
        expect(parsed.src).toContain(`hospeda-badge-${theme}-${size}.svg`);
        expect(new URL(parsed.href).searchParams.get('utm_content')).toBe(`${theme}-${size}`);
    });
});

describe('escapeHtmlAttribute', () => {
    it('escapes every character that could end or open an attribute', () => {
        expect(escapeHtmlAttribute({ value: `a&b"c'd<e>f` })).toBe(
            'a&amp;b&quot;c&#39;d&lt;e&gt;f'
        );
    });

    it('escapes an existing entity once, never twice', () => {
        expect(escapeHtmlAttribute({ value: '&amp;' })).toBe('&amp;amp;');
    });
});

describe('badge paths', () => {
    it('serves each image from the public badge folder', () => {
        expect(buildListingBadgeImagePath({ theme: 'light', size: 'md' })).toBe(
            '/badge/hospeda-badge-light-md.svg'
        );
        expect(
            buildListingBadgeImageUrl({
                siteUrl: 'https://hospeda.com.ar/',
                variant: { theme: 'dark', size: 'sm' }
            })
        ).toBe('https://hospeda.com.ar/badge/hospeda-badge-dark-sm.svg');
    });

    it('names each PNG download after its variant, next to the SVG (HOS-3190)', () => {
        expect(buildListingBadgePngFilename({ theme: 'dark', size: 'lg' })).toBe(
            'hospeda-badge-dark-lg.png'
        );
        expect(buildListingBadgePngPath({ theme: 'light', size: 'sm' })).toBe(
            '/badge/hospeda-badge-light-sm.png'
        );
    });

    it.each([
        ['accommodation', 'mi-cuenta/propiedades/abc/badge'],
        ['venue', 'mi-cuenta/comercio/venue/abc/badge'],
        ['experience', 'mi-cuenta/comercio/experience/abc/badge']
    ] as const)('puts the %s badge page next to its editor', (vertical, expected) => {
        expect(buildListingBadgePagePath({ vertical, listingId: 'abc' })).toBe(expected);
    });

    it('encodes the listing id in the page path', () => {
        expect(buildListingBadgePagePath({ vertical: 'venue', listingId: '../x' })).toBe(
            'mi-cuenta/comercio/venue/..%2Fx/badge'
        );
    });
});
