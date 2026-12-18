import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const pages = [
    ['eventos/[slug].astro', 'buildEventDetailMetadata'],
    ['destinos/[...path].astro', 'buildDestinationDetailMetadata']
] as const;

// Source-based wiring checks, following detail-pages-typed-jsonld.test.ts.
describe.each(pages)('%s — detail metadata', (page, builder) => {
    const source = readFileSync(resolve(__dirname, '../../src/pages/[lang]', page), 'utf8');
    const layout = source.match(/<DetailLayout\b[\s\S]*?\n>/)?.[0] ?? '';

    it('passes the final title without asking the layout to append the brand again', () => {
        expect(layout).toMatch(/\sappendBrandToTitle\s*=\s*\{\s*false\s*\}/);
    });

    it('takes both head fields from the detail metadata builder', () => {
        expect(source).toMatch(
            new RegExp(
                `\\bconst\\s+\\{\\s*title:\\s*seoTitle,\\s*description:\\s*seoDescription\\s*\\}\\s*=\\s*${builder}\\(`
            )
        );
        expect(layout).toMatch(/\stitle\s*=\s*\{\s*seoTitle\s*\}/);
        expect(layout).toMatch(/\sdescription\s*=\s*\{\s*seoDescription\s*\}/);
    });
});

describe('DetailLayout.astro — detail metadata', () => {
    it('forwards the incoming appendBrandToTitle prop to SEOHead', () => {
        const source = readFileSync(
            resolve(__dirname, '../../src/layouts/DetailLayout.astro'),
            'utf8'
        );
        const seoHead = source.match(/<SEOHead\b[^>]*\/>/)?.[0] ?? '';

        expect(source).toMatch(
            /const\s*\{[^{}]*\bappendBrandToTitle\s*,[^{}]*\}\s*=\s*Astro\.props\b/
        );
        expect(seoHead).toMatch(/\sappendBrandToTitle\s*=\s*\{\s*appendBrandToTitle\s*\}/);
    });
});
