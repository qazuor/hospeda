/**
 * Glob/scope parity for the pre-commit registry (HOS-2808, HOS-2799 T-7.1).
 *
 * Each registry entry selects files by hand-written globs, while its CI guard selects
 * them by its own constants (`SCAN_ROOTS`, `TEST_FILE`, `CONFIG_FILE`, ...). If a glob
 * is narrower than the CI scope, pre-commit silently stops checking files CI still
 * checks. This walks every tracked path and requires that each path in a CI scope
 * matches its guard's globs.
 *
 * What it cannot see: a path that is not tracked yet (a new directory layout), and a glob
 * that is WIDER than the scope (harmless: the guard filters by the scope again).
 */
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { matchesAnyGlob } from '../../precommit/glob.js';
import { CI_SCOPES, GUARDS } from '../../precommit/registry.js';
import { cleanGitEnv } from './git-repo.js';

const ROOT = resolve(import.meta.dirname, '../../..');

const TRACKED = execFileSync('git', ['ls-files', '-z'], {
    cwd: ROOT,
    env: cleanGitEnv(),
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024
})
    .split('\0')
    .filter((path) => path.length > 0);

/** Fewer tracked paths than this means the listing failed: not a trustworthy scan. */
const MIN_TRACKED = 10_000;

describe('every CI scope is covered by its registry globs', () => {
    it('reads a real listing, and has a scope for exactly the registered guards', () => {
        expect(TRACKED.length).toBeGreaterThan(MIN_TRACKED);
        expect(Object.keys(CI_SCOPES).sort()).toEqual(GUARDS.map((g) => g.id).sort());
    });

    it.each(GUARDS.map((entry) => [entry.id, entry] as const))('%s', (id, entry) => {
        // Arrange
        const inScope = CI_SCOPES[id];
        if (!inScope) throw new Error(`no CI scope for ${id}`);

        // Act
        const scoped = TRACKED.filter((path) => inScope({ path }));
        const uncovered = scoped.filter((path) => !matchesAnyGlob({ path, globs: entry.globs }));

        // Assert: non-vacuous, and nothing CI scans escapes the globs.
        expect(scoped.length).toBeGreaterThan(0);
        expect(uncovered).toEqual([]);
    });
});
