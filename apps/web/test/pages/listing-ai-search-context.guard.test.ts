import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('contextual listing AI search mounts', () => {
    it.each([
        ['comer-y-salir/rubro/[rubro]', 'venue', 'businessLine: collection.businessLine'],
        ['experiencias/tipo/[type]', 'experience', 'experienceType: collection.type']
    ])('mounts the search with the resolved route facet on %s', (path, vertical, facet) => {
        const source = readFileSync(
            new URL(`../../src/pages/[lang]/${path}/index.astro`, import.meta.url),
            'utf8'
        );

        const mount = source.match(/<ListingAiSearchToolbar\s[\s\S]*?\/>/)?.[0];

        expect(mount).toContain(`vertical="${vertical}"`);
        expect(mount).toContain(`initialListingFilters={{ ${facet} }}`);
    });

    it('forwards the seed to the hydrated search entry', () => {
        const source = readFileSync(
            new URL('../../src/components/ai-search/ListingAiSearchToolbar.astro', import.meta.url),
            'utf8'
        );

        const mount = source.match(/<AiSearchEntry\s[\s\S]*?\/>/)?.[0];

        expect(mount).toContain('client:load');
        expect(mount).toContain('initialListingFilters={initialListingFilters}');
    });

    it.each([
        'alojamientos/tipo/[type]',
        'comer-y-salir/rubro/[rubro]',
        'experiencias/tipo/[type]'
    ])('does not mount the entry on paginated %s', (path) => {
        const source = readFileSync(
            new URL(`../../src/pages/[lang]/${path}/page/[page].astro`, import.meta.url),
            'utf8'
        );

        expect(source).not.toMatch(/<(AiSearchEntry|ListingAiSearchToolbar)\b/);
    });
});
