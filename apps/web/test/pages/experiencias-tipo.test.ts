/**
 * @file experiencias-tipo.test.ts
 * @description Source-read tests for the experience type landing pages
 * (HOS-3040). Astro pages cannot be rendered in Vitest, so this asserts on the
 * source structure, like `comer-y-salir-rubro.test.ts`.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string): string => readFileSync(resolve(__dirname, '../../src', path), 'utf8');

const src = read('pages/[lang]/experiencias/tipo/[type]/index.astro');
const shim = read('pages/[lang]/experiencias/tipo/[type]/page/[page].astro');
const listing = read('pages/[lang]/experiencias/index.astro');
const sitemap = read('pages/sitemap-dynamic.xml.ts');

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
        const start = src.indexOf('applyCacheHeaders({');
        const args = src.slice(start, src.indexOf('});', start));

        expect(args).toContain('hasOnlyPaginationParams');
        expect(args).toContain("cacheClass: 'catalog'");
        expect(args).toContain('CACHE_TAG_COLLECTIONS.experience');
    });

    it('forwards the resolved enum, never the raw segment, to the API', () => {
        expect(src).toContain('type: collection.type');
        expect(src).not.toContain('Astro.params.type,');
    });

    it('drops the type control and reuses the shared filter groups', () => {
        expect(src).toContain('includeTypeGroup: false');
        expect(src).toContain('buildExperienceListingFilterGroups({');
    });

    it('emits CollectionPage + ItemList + BreadcrumbList and a canonical path', () => {
        expect(src).toContain('<CollectionPageJsonLd');
        expect(src).toContain('<ItemListJsonLd');
        expect(src).toContain('jsonLd={!isEmptyCollection}');
        expect(src).toContain('canonicalPath={canonicalPath}');
        expect(src).toContain('noindex={isEmptyCollection}');
    });

    it('is session-blind (never reads the visitor)', () => {
        expect(src).not.toMatch(/Astro\.locals\.(user|session)/);
        expect(src).not.toContain('Astro.cookies');
    });

    it('paginates through the shared shim', () => {
        expect(shim).toContain('handlePaginationRoute');
        expect(shim).toContain(`/experiencias/tipo/\${Astro.params.type}/`);
    });
});

describe('experiencias/index.astro (HOS-3040 / HOS-3052)', () => {
    it('links every type landing by path', () => {
        expect(listing).toContain('buildExperienceTypeCollectionPath({ locale, type })');
        expect(listing).toContain('typeLandingChips');
    });

    it('forwards the price filter converted to centavos', () => {
        expect(listing).toContain('parseExperiencePriceFilter({');
        expect(listing).toContain('...toExperiencePriceApiParams({ values: priceFilter })');
        expect(listing).toContain('buildExperienceListingFilterGroups({');
    });
});

describe('sitemap-dynamic.xml.ts', () => {
    it('advertises populated experience type landings', () => {
        expect(sitemap).toContain('fetchPopulatedExperienceTypePaths({ apiUrl })');
        expect(sitemap).toContain('resolvedExperienceTypes');
    });
});
