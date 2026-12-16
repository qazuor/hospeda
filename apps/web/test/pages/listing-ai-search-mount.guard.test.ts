/**
 * @file listing-ai-search-mount.guard.test.ts
 * @description The venue and experience listings mount the AI search entry,
 * once, for their own vertical (HOS-3049).
 *
 * Vitest cannot render `.astro`, so the mount is pinned on the source: each
 * index page renders exactly one `<ListingAiSearchToolbar>` with the exact
 * `vertical` literal, and the toolbar forwards that vertical to the island.
 * Comments are stripped first, so a commented-out mount does not count.
 *
 * Counting tags is not enough (ronda 2): `{false && <Toolbar/>}` is still a
 * tag. So the EXACT gate is pinned too: the toolbar is rendered by
 * `{!hasError && ( <ListingAiSearchToolbar … /> )}` and nothing else, and
 * `hasError` is the page's `const hasError = !result.ok;` and is never
 * reassigned. Disabling, negating or replacing the gate fails.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = resolve(__dirname, '../../src');

/** Page → the vertical its AI search must search. */
const PAGES: ReadonlyArray<readonly [string, 'venue' | 'experience']> = [
    ['pages/[lang]/comer-y-salir/index.astro', 'venue'],
    ['pages/[lang]/experiencias/index.astro', 'experience']
];

/** Source without JS block comments, JSX comments or HTML comments. */
function withoutComments(source: string): string {
    return source
        .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/<!--[\s\S]*?-->/g, '');
}

/**
 * Every self-closing `<Tag ... />` of a component, attributes included. Matched
 * up to `/>` (not the first `>`): attribute expressions such as
 * `showViewToggle={total > 0}` contain a bare `>`.
 */
function selfClosingTags(source: string, tag: string): readonly string[] {
    return [...source.matchAll(new RegExp(`<${tag}\\b[\\s\\S]*?\\/>`, 'g'))].map((m) => m[0]);
}

/** The only accepted wrapper: `{!hasError && ( <ListingAiSearchToolbar … /> )}`. */
const GATED_MOUNT = /\{\s*!hasError\s*&&\s*\(\s*<ListingAiSearchToolbar\b[\s\S]*?\/>\s*\)\s*\}/g;

describe('venue / experience listing pages mount the AI search', () => {
    it.each(PAGES)('%s mounts exactly one toolbar with vertical="%s"', (rel, vertical) => {
        // Arrange
        const source = withoutComments(readFileSync(resolve(SRC, rel), 'utf8'));

        // Act
        const mounts = selfClosingTags(source, 'ListingAiSearchToolbar');

        // Assert
        expect(mounts).toHaveLength(1);
        expect(mounts[0]).toMatch(new RegExp(`\\bvertical="${vertical}"`));
        expect(source).toContain(
            "import ListingAiSearchToolbar from '@/components/ai-search/ListingAiSearchToolbar.astro';"
        );
    });

    it.each(PAGES)('%s renders it only behind the exact `!hasError` gate', (rel) => {
        // Arrange
        const source = withoutComments(readFileSync(resolve(SRC, rel), 'utf8'));

        // Act
        const gated = [...source.matchAll(GATED_MOUNT)];
        const definitions = source.match(/\bhasError\s*=[^=]/g) ?? [];

        // Assert: the single mount is the gated one...
        expect(gated).toHaveLength(1);
        expect(selfClosingTags(gated[0]?.[0] ?? '', 'ListingAiSearchToolbar')).toHaveLength(1);
        // ...and the gate means "the listing request did not fail", assigned once.
        expect(source).toContain('const hasError = !result.ok;');
        expect(definitions).toHaveLength(1);
    });

    it('the toolbar forwards its vertical to the entry island, hydrated on load', () => {
        // Arrange
        const source = withoutComments(
            readFileSync(resolve(SRC, 'components/ai-search/ListingAiSearchToolbar.astro'), 'utf8')
        );

        // Act
        const mounts = selfClosingTags(source, 'AiSearchEntry');

        // Assert
        expect(mounts).toHaveLength(1);
        expect(mounts[0]).toContain('listingVertical={vertical}');
        expect(mounts[0]).toContain('client:load');
    });
});
