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

    it.each([
        ['comer-y-salir', 'venueApi'],
        ['experiencias', 'experiencesApi']
    ])('%s/[slug].md.ts reads the dedicated FAQ endpoint the page reads', (segment, api) => {
        const source = read(`pages/[lang]/${segment}/[slug].md.ts`).replace(/\s+/g, ' ');
        expect(source).toContain(
            `loadSupplement: createListingFaqSupplement({ fetchFaqs: ({ id }) => ${api}.getFaqs({ id }) })`
        );
    });

    it('destinos/[slug].md.ts makes the same three count reads as the page', () => {
        const twin = read('pages/[lang]/destinos/[slug].md.ts').replace(/\s+/g, ' ');
        const page = read('pages/[lang]/destinos/[...path].astro');
        const pairs = [
            [
                'accommodationsApi.getByDestination({ destinationId })',
                'accommodationsApi.getByDestination({ destinationId: destId })'
            ],
            // HOS-3154: the page lists a department's events by `ancestorId`;
            // for every other type `listingScope` is `{ destinationId: destId }`
            // (buildDestinationListingScope), the twin's argument. A department's
            // robots decision reads its child cities, not these counts.
            [
                'eventsApi.list({ pageSize: 3, destinationId })',
                'eventsApi.list({ pageSize: 3, ...listingScope })'
            ],
            ['destinationsApi.getStats({ id })', 'destinationsApi.getStats({ id: destId })']
        ] as const;
        for (const [inTwin, inPage] of pairs) {
            expect(twin).toContain(inTwin);
            expect(page).toContain(inPage);
        }
        expect(twin).toContain('loadSupplement: createDestinationSupplement({');
        expect(page).toContain('resolveDestinationNoindex({');
        expect(page).toContain('noindex={isThinContent}');
    });

    it('DetailLayout renders the alternate link', () => {
        const source = read('layouts/DetailLayout.astro');
        expect(source).toContain(
            '<link rel="alternate" type="text/markdown" href={markdownAlternateHref} />'
        );
    });

    it('the middleware negotiates before parsing the session and varies the detail HTML', () => {
        const source = read('middleware.ts');
        const negotiate = source.indexOf('const markdownRedirect =');
        const session = source.indexOf('const needsSession =');
        expect(negotiate).toBeGreaterThan(-1);
        expect(negotiate).toBeLessThan(session);
        expect(source).toContain('if (markdownRedirect) return markdownRedirect;');
        expect(source).toContain('(await negotiateDestinationHierarchyRedirect({');
        expect(source).toContain('destinationsApi.getByPath({ path: destinationPath })');
        // HOS-3146: the URL test lives in `negotiatesOnAccept` (markdown-routes.ts).
        expect(source).toContain(
            "if (negotiatesOnAccept({ path })) {\n        response.headers.append('Vary', 'Accept');"
        );
        expect(read('lib/markdown-export/markdown-routes.ts')).toContain(
            'matchDestinationHierarchyPath({ path }) !== null'
        );
    });

    it('[lang]/index.md.ts serves the home twin, session-blind (HOS-3146)', () => {
        const source = read('pages/[lang]/index.md.ts');
        expect(source).toContain('serveHomeMarkdown({ lang: params.lang, siteUrl: getSiteUrl() })');
        const code = source.replace(/\/\*\*[\s\S]*?\*\//g, '');
        expect(code).not.toMatch(/cookie|locals|session|headers\.get/i);
    });

    it('the home advertises its twin and the middleware varies it (HOS-3146)', () => {
        const home = read('pages/[lang]/index.astro').replace(/\s+/g, ' ');
        expect(home).toContain(
            'rel="alternate" type="text/markdown" href={buildCanonicalUrl({ path: buildHomeMarkdownPath({ locale }), siteUrl })}'
        );
        expect(read('lib/markdown-export/markdown-routes.ts')).toContain(
            'matchMarkdownHomePath({ path }) !== null'
        );
    });

    it('the middleware answers the Markdown 404 before the HTML rewrite (HOS-3146)', () => {
        const source = read('middleware.ts');
        const markdown = source.indexOf(
            'await answerMarkdownNotFound({ response, isNestedPass, acceptHeader, locale })'
        );
        const rewrite = source.indexOf("response = await context.rewrite('/404');");
        expect(markdown).toBeGreaterThan(-1);
        expect(markdown).toBeLessThan(rewrite);
        expect(source).toContain('response = md404;');
    });
});
