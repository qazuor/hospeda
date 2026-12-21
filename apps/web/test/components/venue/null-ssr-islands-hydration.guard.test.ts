/**
 * Guard (HOS-2274): islands that render NOTHING during SSR must never be
 * mounted with `client:visible`.
 *
 * Astro's `client:visible` attaches its IntersectionObserver to the island's
 * children (`<astro-island>` is `display: contents`). An island that renders
 * `null` at SSR has no children, so the observer never fires and the island
 * never hydrates, silently. `client:idle` has no such dependency.
 *
 * Add a component here when its initial render is `null` (loading state,
 * client-only data) and it is mounted from an `.astro` file.
 */

import { globSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC_ROOT = join(__dirname, '../../../src');

/** Islands whose SSR output is empty. */
const NULL_AT_SSR_ISLANDS = ['VenueGuestListSignup', 'VenueOpenNowBadge'] as const;

/** Returns every offending mount as `<file>: <island>`. */
function findVisibleMounts(): readonly string[] {
    const files = globSync('**/*.astro', { cwd: SRC_ROOT });
    const offenders: string[] = [];
    for (const file of files) {
        const source = readFileSync(join(SRC_ROOT, file), 'utf8');
        for (const island of NULL_AT_SSR_ISLANDS) {
            const mount = new RegExp(`<${island}\\b[\\s\\S]*?/>`, 'g');
            for (const match of source.matchAll(mount)) {
                if (/\bclient:visible\b/.test(match[0])) {
                    offenders.push(`${relative(SRC_ROOT, join(SRC_ROOT, file))}: ${island}`);
                }
            }
        }
    }
    return offenders;
}

describe('islands that render null at SSR', () => {
    it('are never mounted with client:visible', () => {
        // Arrange / Act
        const offenders = findVisibleMounts();

        // Assert
        expect(offenders).toEqual([]);
    });

    it('are still mounted somewhere (the scan is not vacuous)', () => {
        const files = globSync('**/*.astro', { cwd: SRC_ROOT });
        const all = files.map((f) => readFileSync(join(SRC_ROOT, f), 'utf8')).join('\n');
        for (const island of NULL_AT_SSR_ISLANDS) {
            expect(all).toContain(`<${island}`);
        }
    });
});
