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

    it('should hand the event seoI18n to the metadata resolver and the JSON-LD description', () => {
        // Arrange
        const source = readPage('eventos/[slug].astro');

        // Act
        const metadataCall = extractCall({ source, callee: 'buildEventDetailMetadata' });

        // Assert: the metadata resolver receives the whole transformed event,
        // which carries `seoI18n`, and the page destructures it for JSON-LD.
        expect(metadataCall).toMatch(/^buildEventDetailMetadata\(\{\s*\.\.\.event,/);
        expect(source).toMatch(/\bseoI18n,[\s\S]*?\}\s*=\s*event;/);
        expect(extractCall({ source, callee: 'resolveSeoOverride' })).toMatch(
            /resolveSeoOverride\(\{\s*locale,\s*seoI18n\s*\}\)/
        );
    });
});
