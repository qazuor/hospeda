/**
 * @file markdown-twin-wiring.test.ts
 * @description HOS-962 — the wiring of the Markdown twins that only the
 * sources show (`.astro` frontmatter and the middleware cannot render here):
 *
 * - each of the six detail pages advertises its twin through `DetailLayout`'s
 *   `markdownAlternateHref`, for its own entity type and its own slug;
 * - `DetailLayout` emits it as `<link rel="alternate" type="text/markdown">`;
 * - each `[slug].md.ts` endpoint hands the whole request to
 *   `serveEntityMarkdown` with its entity type and the page's own fetcher;
 * - the middleware negotiates `Accept` BEFORE the session is parsed and adds
 *   `Vary: Accept` to the detail HTML.
 *
 * The behaviour itself is tested in `test/lib/markdown-export/`.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = resolve(__dirname, '../../src');

const PAGES = [
    ['accommodation', 'alojamientos', '[slug].astro', 'accommodationsApi'],
    ['venue', 'comer-y-salir', '[slug].astro', 'venueApi'],
    ['experience', 'experiencias', '[slug].astro', 'experiencesApi'],
    ['destination', 'destinos', '[...path].astro', 'destinationsApi'],
    ['event', 'eventos', '[slug].astro', 'eventsApi'],
    ['post', 'publicaciones', '[slug].astro', 'postsApi']
] as const;

function read(path: string): string {
    return readFileSync(resolve(SRC, path), 'utf8');
}

describe('Markdown twin wiring (HOS-962)', () => {
    for (const [entityType, segment, page, api] of PAGES) {
        it(`${segment}/${page} advertises its own .md`, () => {
            const source = read(`pages/[lang]/${segment}/${page}`);
            expect(source).toContain(
                `markdownAlternateHref={buildMarkdownUrl({ siteUrl: getSiteUrl(), entityType: '${entityType}', locale, slug })}`
            );
        });

        it(`${segment}/[slug].md.ts serves the ${entityType} twin`, () => {
            const source = read(`pages/[lang]/${segment}/[slug].md.ts`);
            expect(source).toContain(`entityType: '${entityType}'`);
            expect(source).toContain(`fetchDetail: ({ slug }) => ${api}.getBySlug({ slug })`);
            expect(source).toContain('slug: params.slug');
            expect(source).toContain('lang: params.lang');
            const code = source.replace(/\/\*\*[\s\S]*?\*\//g, '');
            expect(code).not.toMatch(/cookie|locals|session|headers\.get/i);
        });
    }

    it('DetailLayout renders the alternate link', () => {
        const source = read('layouts/DetailLayout.astro');
        expect(source).toContain(
            '<link rel="alternate" type="text/markdown" href={markdownAlternateHref} />'
        );
    });

    it('the middleware negotiates before parsing the session and varies the detail HTML', () => {
        const source = read('middleware.ts');
        const negotiate = source.indexOf('const markdownRedirect = negotiateMarkdownRedirect(');
        const session = source.indexOf('const needsSession =');
        expect(negotiate).toBeGreaterThan(-1);
        expect(negotiate).toBeLessThan(session);
        expect(source).toContain('if (markdownRedirect) return markdownRedirect;');
        expect(source).toContain("response.headers.append('Vary', 'Accept');");
    });
});
