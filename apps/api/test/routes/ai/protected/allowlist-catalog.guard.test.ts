/**
 * GUARD (HOS-3032): every target slug of the AI search allowlists exists in the
 * seeded catalog.
 *
 * `AMENITY_ALLOWLIST` and `FEATURE_ALLOWLIST` map user words to catalog slugs.
 * A target that is not a real slug never resolves to a row, so the filter is
 * dropped without any error (`bbq` shipped for six months while the catalog
 * slug is `bbq_grill`). The catalog slugs are read from the seed baseline JSON
 * in `packages/seed`, never from a hand-written list.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
    AMENITY_ALLOWLIST,
    FEATURE_ALLOWLIST
} from '../../../../src/routes/ai/protected/amenity-allowlist';

const SEED_DATA = resolve(__dirname, '../../../../../../packages/seed/src/data');

/** Reads the `slug` of every baseline JSON file in a seed catalog directory. */
function readCatalogSlugs(directory: 'amenity' | 'feature'): ReadonlySet<string> {
    const dir = join(SEED_DATA, directory);
    const slugs = readdirSync(dir)
        .filter((name) => name.endsWith('.json'))
        .map(
            (name) => (JSON.parse(readFileSync(join(dir, name), 'utf8')) as { slug?: string }).slug
        )
        .filter((slug): slug is string => typeof slug === 'string');
    return new Set(slugs);
}

/** Returns `locale.term -> slug` entries whose slug is not in the catalog. */
function findUnknownTargets(params: {
    readonly allowlist: Readonly<Record<string, Readonly<Record<string, string>>>>;
    readonly catalog: ReadonlySet<string>;
}): readonly string[] {
    return Object.entries(params.allowlist).flatMap(([locale, dict]) =>
        Object.entries(dict)
            .filter(([, slug]) => !params.catalog.has(slug))
            .map(([term, slug]) => `${locale}.${term} -> ${slug}`)
    );
}

describe('AI search allowlists target real catalog slugs (HOS-3032)', () => {
    const amenities = readCatalogSlugs('amenity');
    const features = readCatalogSlugs('feature');

    it('reads a non-empty catalog from the seed baseline', () => {
        expect(amenities.size).toBeGreaterThan(0);
        expect(features.size).toBeGreaterThan(0);
        expect(amenities.has('pool')).toBe(true);
    });

    it('every AMENITY_ALLOWLIST target is a seeded amenity slug', () => {
        expect(findUnknownTargets({ allowlist: AMENITY_ALLOWLIST, catalog: amenities })).toEqual(
            []
        );
    });

    it('every FEATURE_ALLOWLIST target is a seeded feature slug', () => {
        expect(findUnknownTargets({ allowlist: FEATURE_ALLOWLIST, catalog: features })).toEqual([]);
    });
});
