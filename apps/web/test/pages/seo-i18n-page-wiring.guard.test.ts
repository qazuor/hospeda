/**
 * @file seo-i18n-page-wiring.guard.test.ts
 * @description The three detail pages with translated SEO (HOS-3170) pass
 * `seoI18n` into the resolver that builds their <title> and description.
 *
 * The resolvers are unit-tested on their own; what nothing else catches is a
 * page that stops handing them `seoI18n`, which silently serves the generated
 * copy on en/pt instead of the curated override. This guard reads the page
 * source and pins each hand-off.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const readPage = (path: string): string =>
    readFileSync(resolve(__dirname, '../../src/pages/[lang]', path), 'utf8');

/**
 * Returns the source of the first `<callee>({ ... })` call, from the callee
 * name to its matching closing parenthesis.
 */
const extractCall = ({ source, callee }: { source: string; callee: string }): string => {
    const start = source.indexOf(`${callee}(`);
    if (start === -1) return '';
    let depth = 0;
    for (let index = start + callee.length; index < source.length; index++) {
        const char = source[index];
        if (char === '(') depth++;
        if (char === ')') {
            depth--;
            if (depth === 0) return source.slice(start, index + 1);
        }
    }
    return '';
};

describe('seoI18n page wiring (HOS-3170)', () => {
    it('should pass seoI18n into the destination detail metadata resolver', () => {
        // Arrange
        const source = readPage('destinos/[...path].astro');

        // Act
        const call = extractCall({ source, callee: 'buildDestinationDetailMetadata' });

        // Assert
        expect(call).not.toBe('');
        expect(call).toMatch(/\bseoI18n:\s*result\.data\.seoI18n\b/);
    });

    it('should resolve the post SEO override from post.seoI18n', () => {
        // Arrange
        const source = readPage('publicaciones/[slug].astro');

        // Act
        const call = extractCall({ source, callee: 'resolveSeoOverride' });

        // Assert
        expect(call).toMatch(/\bseoI18n:\s*post\.seoI18n\b/);
        expect(source).toMatch(/localizedStored:\s*seoLocalized\.title\b/);
        expect(source).toMatch(/localizedStored:\s*seoLocalized\.description\b/);
    });

    it('should hand the event seoI18n to the metadata resolver (and publish its description as JSON-LD)', () => {
        // Arrange
        const source = readPage('eventos/[slug].astro');

        // Act
        const metadataCall = extractCall({ source, callee: 'buildEventDetailMetadata' });

        // Assert: the metadata resolver receives the whole transformed event,
        // which carries `seoI18n`. The JSON-LD reuses the resolved description
        // (HOS-3212), so it can never be the Spanish summary on en/pt.
        expect(metadataCall).toMatch(/^buildEventDetailMetadata\(\{\s*\.\.\.event,/);
        expect(metadataCall).toMatch(/\bsummaryLang:\s*blockLang\.summary\b/);
        expect(source).toMatch(/<EventJsonLd[\s\S]*?description=\{seoDescription\}/);
    });
});

describe('meta description never falls back to Spanish (HOS-3212)', () => {
    it.each([
        [
            'destinos/[...path].astro',
            'buildDestinationDetailMetadata',
            /summaryLang:\s*blockLang\.summary\b/
        ],
        [
            'alojamientos/[slug].astro',
            'resolveSeoDescription',
            /summaryLang:\s*blockLang\.summary\b/
        ],
        [
            'experiencias/[slug].astro',
            'resolveSeoDescription',
            /summaryLang:\s*blockLang\.summary\b/
        ],
        [
            'comer-y-salir/[slug].astro',
            'resolveSeoDescription',
            /summaryLang:\s*blockLang\.summary\b/
        ],
        [
            'publicaciones/[slug].astro',
            'resolveSeoDescription',
            /summaryLang:\s*postLang\.summary\b/
        ]
    ])('should hand %s the summary-language marker', (page, callee, marker) => {
        // Arrange
        const source = readPage(page);

        // Act
        const call = extractCall({ source, callee });

        // Assert
        expect(call).not.toBe('');
        expect(call).toMatch(marker);
    });

    it.each([
        ['alojamientos/[slug].astro', 'accommodations.serp.description'],
        ['experiencias/[slug].astro', 'experience.serp.description'],
        ['comer-y-salir/[slug].astro', 'venue.serp.description'],
        ['publicaciones/[slug].astro', 'blog.serp.description']
    ])('should generate the %s fallback description from i18n', (page, key) => {
        expect(readPage(page)).toContain(`t('${key}'`);
    });
});

describe('JSON-LD description is locale-safe (HOS-3212)', () => {
    /** Returns the opening tag of the first `<Component ...>` and its `description` attribute value. */
    const readJsonLdDescription = ({
        source,
        component
    }: {
        source: string;
        component: string;
    }) => {
        const start = source.indexOf(`<${component}`);
        if (start === -1) return { found: false, value: '' };
        const close = source.indexOf('/>', start);
        const tag = source.slice(start, close === -1 ? undefined : close);
        return { found: true, value: (tag.match(/\bdescription=\{([^}]*)\}/)?.[1] ?? '').trim() };
    };

    it.each([
        ['destinos/[...path].astro', 'PlaceJsonLd'],
        ['alojamientos/[slug].astro', 'LodgingBusinessJsonLd'],
        ['eventos/[slug].astro', 'EventJsonLd'],
        ['comer-y-salir/[slug].astro', 'VenueJsonLd'],
        ['experiencias/[slug].astro', 'TouristAttractionJsonLd'],
        ['publicaciones/[slug].astro', 'ArticleJsonLd']
    ])('should publish the resolved description in %s <%s>', (page, component) => {
        // Arrange
        const source = readPage(page);

        // Act
        const { found, value } = readJsonLdDescription({ source, component });

        // Assert: the component exists and its description is the resolved one,
        // never the raw (possibly Spanish) summary/description.
        expect({ page, component, found }).toEqual({ page, component, found: true });
        expect({ page, value }).toEqual({ page, value: 'seoDescription' });
    });
});
