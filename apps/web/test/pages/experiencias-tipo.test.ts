/**
 * @file experiencias-tipo.test.ts
 * @description Tests for the experience type landing pages (HOS-3040) and the
 * listing wiring (HOS-3052). Astro pages cannot be rendered in Vitest, so the
 * landing is asserted on source STRUCTURE (scoped to the exact call or JSX it
 * is about, so an unrelated string elsewhere cannot satisfy a test) and the
 * pagination shim is EXECUTED: its frontmatter runs against a stub `Astro`.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { resolveExperienceTypePaginationBasePath } from '../../src/lib/experience/experience-type-collection';
import { handlePaginationRoute } from '../../src/lib/listing/listing-pagination';

const read = (path: string): string => readFileSync(resolve(__dirname, '../../src', path), 'utf8');

const src = read('pages/[lang]/experiencias/tipo/[type]/index.astro');
const shim = read('pages/[lang]/experiencias/tipo/[type]/page/[page].astro');
const listing = read('pages/[lang]/experiencias/index.astro');
const sitemap = read('lib/seo/entity-sitemaps.ts');

/** Text of the balanced `(...)` group that opens right after `marker`. */
function callArgs(source: string, marker: string): string {
    const start = source.indexOf(marker);
    expect(start, `${marker} not found`).toBeGreaterThan(-1);
    const open = start + marker.length - 1;
    let depth = 0;
    for (let i = open; i < source.length; i++) {
        if (source[i] === '(') depth++;
        if (source[i] === ')' && --depth === 0) return source.slice(open, i + 1);
    }
    throw new Error(`unbalanced call after ${marker}`);
}

/** Template part of an `.astro` file (after the frontmatter). */
const template = (source: string): string => source.split('\n---\n').slice(1).join('\n---\n');

describe('experiencias/tipo/[type]/index.astro', () => {
    it('answers 404 for an unknown segment BEFORE caching and fetching', () => {
        const resolveAt = src.indexOf('resolveExperienceTypeCollection({');
        const notFoundAt = src.indexOf('return new Response(null, { status: 404 });', resolveAt);

        expect(resolveAt).toBeGreaterThan(-1);
        expect(notFoundAt).toBeGreaterThan(resolveAt);
        expect(notFoundAt).toBeLessThan(src.indexOf('applyCacheHeaders({'));
        expect(notFoundAt).toBeLessThan(src.indexOf('experiencesApi.list({'));
    });

    it('is edge-cacheable only with pagination params, catalog class, collection tag', () => {
        const args = callArgs(src, 'applyCacheHeaders(');

        expect(args).toContain('hasOnlyPaginationParams');
        expect(args).toContain("cacheClass: 'catalog'");
        expect(args).toContain('CACHE_TAG_COLLECTIONS.experience');
    });

    it('passes the RESOLVED type (not the query, not undefined) inside the experiences list call', () => {
        const args = callArgs(src, 'experiencesApi.list(');

        expect(args).toMatch(/\btype:\s*collection\.type\b/);
        expect(args).not.toMatch(/\btype:\s*(undefined|type)\b/);
        expect(src).not.toMatch(/url\.searchParams\.get\('type'\)/);
    });

    it('drops the type control and reuses the shared filter groups', () => {
        expect(callArgs(src, 'buildExperienceListingFilterGroups(')).toContain(
            'includeTypeGroup: false'
        );
    });

    it('emits CollectionPage + ItemList + BreadcrumbList and a canonical path', () => {
        const tpl = template(src);

        expect(tpl).toContain('<CollectionPageJsonLd');
        expect(tpl).toContain('<ItemListJsonLd');
        expect(tpl).toContain('jsonLd={!isEmptyCollection}');
        expect(tpl).toContain('canonicalPath={canonicalPath}');
        expect(tpl).toContain('noindex={isEmptyCollection}');
    });

    it('renders the sibling type links in the template', () => {
        expect(template(src)).toContain('chips={typeChips}');
        expect(callArgs(src, 'buildExperienceTypeLinks(')).toContain('activeType: collection.type');
    });

    it('is session-blind (never reads the visitor)', () => {
        expect(src).not.toMatch(/Astro\.locals\.(user|session)/);
        expect(src).not.toContain('Astro.cookies');
    });
});

describe('experiencias/tipo/[type]/page/[page].astro (executed)', () => {
    /** Runs the shim frontmatter against a stub `Astro` and reports what it did. */
    async function runShim(params: Record<string, string>, search = '') {
        const frontmatter = shim
            .split('\n---\n')[0]
            ?.replace(/^---\n/, '')
            .split('\n')
            .filter((line) => !line.startsWith('import '))
            .join('\n');
        const redirect = vi.fn((path: string, status?: number) => ({ redirect: path, status }));
        const rewrite = vi.fn(async (path: string) => ({ rewrite: path }));
        const Astro = { params, url: new URL(`http://x/${search}`), redirect, rewrite };
        const run = new (Object.getPrototypeOf(async () => undefined).constructor)(
            'Astro',
            'resolveExperienceTypePaginationBasePath',
            'handlePaginationRoute',
            frontmatter
        ) as (...args: unknown[]) => Promise<unknown>;
        const response = await run(
            Astro,
            resolveExperienceTypePaginationBasePath,
            handlePaginationRoute
        );
        return { response, redirect, rewrite };
    }

    it('answers 404 DIRECTLY (no redirect issued) for an unknown type on /page/1/', async () => {
        const { response, redirect, rewrite } = await runShim({
            lang: 'es',
            type: 'nope',
            page: '1'
        });

        expect((response as Response).status).toBe(404);
        expect(redirect).not.toHaveBeenCalled();
        expect(rewrite).not.toHaveBeenCalled();
    });

    it('answers 404 for an unknown type on /page/2/ and on an English enum value', async () => {
        for (const [type, page] of [
            ['nope', '2'],
            ['EXCURSION', '1']
        ] as const) {
            const { response, redirect, rewrite } = await runShim({ lang: 'es', type, page });

            expect((response as Response).status).toBe(404);
            expect(redirect).not.toHaveBeenCalled();
            expect(rewrite).not.toHaveBeenCalled();
        }
    });

    it('redirects page 1 of a valid type to the canonical landing', async () => {
        const { redirect } = await runShim({ lang: 'es', type: 'excursiones', page: '1' }, '?q=a');

        expect(redirect).toHaveBeenCalledWith('/es/experiencias/tipo/excursiones/?q=a', 301);
    });

    it('rewrites page N of a valid type to the landing with ?page=N', async () => {
        const { rewrite } = await runShim({ lang: 'en', type: 'excursiones', page: '3' });

        expect(rewrite).toHaveBeenCalledWith('/en/experiencias/tipo/excursiones/?page=3');
    });

    it('still calls the shared helper (pagination guard contract)', () => {
        expect(shim).toContain('handlePaginationRoute');
    });
});

describe('experiencias/index.astro (HOS-3040 / HOS-3052)', () => {
    it('RENDERS the type landing links, not just declares them', () => {
        expect(template(listing)).toContain('chips={typeLandingChips}');
        expect(callArgs(listing, 'buildExperienceTypeLinks(')).toContain('iconFor');
    });

    it('builds the list query on the shared reader (which owns the centavos conversion)', () => {
        // The pesos -> centavos contract is pinned in test/lib/listing/public-listing-query.test.ts.
        expect(listing).toContain('readExperienceListingQuery({ url })');
        expect(callArgs(listing, 'experiencesApi.list(')).toBe('(query)');
    });

    it('builds its sidebar through the shared groups (which own the price slider)', () => {
        const args = callArgs(listing, 'buildExperienceListingFilterGroups(');

        expect(args).toContain('includeTypeGroup: true');
        expect(listing).not.toContain("id: 'price'");
    });
});

describe('sitemap-dynamic.xml.ts', () => {
    it('advertises populated collections (venue + experience types) through one reader', () => {
        expect(sitemap).toContain('resolveExperienceTypeSitemapCollections({ items })');
    });
});
