import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { CACHE_TAG_COLLECTIONS } from '@repo/cache-tags';
import { describe, expect, it } from 'vitest';
import { buildEventDetailCachePolicy } from '../../src/lib/events/event-detail-cache';

const event = { slug: 'river-festival', eventId: 'event-id' };
const cards = [
    { id: 'hotel-id', slug: 'river-hotel' },
    { id: 'cabin-id', slug: 'river-cabin' }
];

describe('event detail cache policy', () => {
    it('tags every displayed accommodation by ID only', () => {
        const { tags } = buildEventDetailCachePolicy({ ...event, cards });

        expect(tags.filter((tag) => tag.startsWith('accom-')).sort()).toEqual([
            'accom-cabin-id',
            'accom-hotel-id'
        ]);
    });

    it('does not tag any collection', () => {
        const { tags } = buildEventDetailCachePolicy({ ...event, cards });
        const collectionTags = new Set<string>(Object.values(CACHE_TAG_COLLECTIONS));

        expect(tags.filter((tag) => collectionTags.has(tag))).toEqual([]);
    });

    it('keeps the event tags when no accommodation is shown', () => {
        expect(buildEventDetailCachePolicy({ ...event, cards: [] })).toEqual({
            cacheable: true,
            tags: ['event-river-festival', 'event-event-id']
        });
    });

    it('does not cache a detail that cannot be tagged by event', () => {
        const { cacheable } = buildEventDetailCachePolicy({ slug: '', eventId: '', cards });

        expect(cacheable).toBe(false);
    });
});

describe('event detail cache wiring', () => {
    const source = readFileSync(
        resolve(__dirname, '../../src/pages/[lang]/eventos/[slug].astro'),
        'utf8'
    );

    it('includes tags for displayed cards and the entities used by the snippet', () => {
        expect(source).toMatch(/<EventNearbyStays\b[^>]*\bcards=\{nearbyStays\.cards\}/);
        expect(source).toMatch(
            /const\s+cachePolicy\s*=\s*buildEventDetailCachePolicy\(\{\s*slug,\s*eventId,\s*cards:\s*nearbyStays\.cards\s*,?\s*\}\)/
        );
        expect(source).toMatch(
            /applyCacheHeaders\(\{[^}]*\bcacheable:\s*cachePolicy\.cacheable\s*,/
        );
        expect(source).toMatch(/applyCacheHeaders\(\{[^}]*\btags:\s*\[\s*\.\.\.cachePolicy\.tags,/);
        expect(source).toContain(
            "buildEntityCacheTags({ entity: 'destination', id: destinationId })"
        );
    });

    it('vetoes caching when the nearby stays read is degraded', () => {
        const [beforeCacheHeaders] = source.split('applyCacheHeaders({', 1);

        expect(beforeCacheHeaders).toMatch(
            /^\s*if\s*\(nearbyStays\.degraded\)\s*markResponseDegraded\(\{\s*locals:\s*Astro\.locals\s*\}\);/m
        );
    });
});
