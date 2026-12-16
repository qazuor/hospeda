/**
 * @file llms-purge-cross-check.test.ts
 * @description Publishing or unpublishing ANY public entity purges BOTH llms
 * files (HOS-3085 review round 1).
 *
 * The two halves live in different packages and nothing else ties them: the
 * purge side is `getAffectedCacheTags` in `@repo/service-core` (called by every
 * service write), the cache side is the tag list the llms routes declare. The
 * round-0 index declared four collections while linking six sections, so a
 * venue or experience write evicted `llms-full.txt` and left `llms.txt` stale.
 *
 * This runs the REAL mapper (imported by path: it is pure and depends only on
 * `@repo/cache-tags`, which `apps/web` already has) for a publish-shaped change
 * of each of the six collections, and requires its tags to intersect the tags
 * BOTH routes actually emit on the wire.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { getAffectedCacheTags } from '../../../../../packages/service-core/src/revalidation/entity-tag-mapper';
import { stubLlmsFetch } from '../../fixtures/llms-api-payloads';

vi.mock('@/lib/env', async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    return {
        ...actual,
        getSiteUrl: vi.fn(() => 'https://hospeda.test'),
        getApiUrl: vi.fn(() => 'https://api.hospeda.test'),
        getNoindexHosts: vi.fn(() => undefined)
    };
});

/** The six public collections, each as the change a publish/unpublish emits. */
const COLLECTION_CHANGES = [
    { entityType: 'accommodation', slug: 'cabanas-del-rio', id: 'a-1', destinationSlug: 'colon' },
    { entityType: 'destination', slug: 'colon', id: 'd-1' },
    { entityType: 'event', slug: 'fiesta', id: 'e-1', destinationSlug: 'colon' },
    { entityType: 'post', slug: 'guia-termas', id: 'p-1' },
    { entityType: 'venue', slug: 'parrilla', id: 'v-1', destinationSlug: 'colon' },
    { entityType: 'experience', slug: 'kayak', id: 'x-1', destinationSlug: 'colon' }
] as const;

/** The bare tags a route emitted, with the deployment namespace removed. */
async function emittedTags(route: 'llms.txt' | 'llms-full.txt'): Promise<ReadonlySet<string>> {
    stubLlmsFetch();
    const { GET } =
        route === 'llms.txt'
            ? await import('../../../src/pages/llms.txt.js')
            : await import('../../../src/pages/llms-full.txt.js');
    const response = await GET({
        request: new Request(`https://hospeda.com.ar/${route}`, {
            headers: { host: 'hospeda.com.ar' }
        })
    } as never);
    expect(response.status).toBe(200);
    const header = response.headers.get('Cache-Tag') ?? '';
    return new Set(header.split(',').map((tag) => tag.replace(/^test:/, '')));
}

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('llms purge cross-check — every collection write reaches both files', () => {
    it.each([
        'llms.txt',
        'llms-full.txt'
    ] as const)('%s is purged by a write to each of the six collections', async (route) => {
        // Arrange
        const declared = await emittedTags(route);

        // Act + Assert
        for (const change of COLLECTION_CHANGES) {
            const purged = getAffectedCacheTags(change);
            const hit = purged.filter((tag) => declared.has(tag));
            expect(hit, `${change.entityType} write does not purge ${route}`).not.toEqual([]);
        }
    });

    it('the environment catch-all is not what makes it pass (it is not a purge tag)', () => {
        for (const change of COLLECTION_CHANGES) {
            expect(getAffectedCacheTags(change)).not.toContain('all');
        }
    });
});
