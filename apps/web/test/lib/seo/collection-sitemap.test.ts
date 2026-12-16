import { describe, expect, it } from 'vitest';
import { listExperienceTypeCollections } from '../../../src/lib/experience/experience-type-collection';
import { resolveExperienceTypeSitemapCollections } from '../../../src/lib/seo/experience-type-sitemap';

describe('Experience type sitemap collections', () => {
    it('retains all rows for populated types and omits empty types', () => {
        const [first, second] = listExperienceTypeCollections();
        expect(first).toBeDefined();
        expect(second).toBeDefined();
        if (!first || !second) throw new Error('Expected multiple experience types');
        const items = [
            { slug: 'first', type: first.type },
            { slug: 'second', type: first.type }
        ];

        const collections = resolveExperienceTypeSitemapCollections({ items });

        expect(collections).toEqual([{ path: `/experiencias/tipo/${first.urlSlug}/`, items }]);
        expect(collections.map(({ path }) => path)).not.toContain(
            `/experiencias/tipo/${second.urlSlug}/`
        );
    });
});
