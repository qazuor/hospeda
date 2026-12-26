/**
 * Unit tests for the new-test-location guard (HOS-3703, F3.83).
 *
 * The frozen-list comparison is tested PURE (sets in, verdict out) so each
 * rule is pinned independently of the repo; the filesystem cases run against
 * a synthetic workspace tree; the git cases run against a throwaway repo.
 * The repo-wide run happens in CI (Guards job) and via `pnpm
 * check:new-test-location`; these tests are what stop the set semantics from
 * quietly degrading into a length comparison.
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
    ALLOWLIST_PATH,
    evaluate,
    findOutOfPlaceTests,
    packagesWithSrc,
    pruneFrozenList,
    readBaseList
} from '../check-new-test-location.js';

let fixtureRoot: string | null = null;

function makeFixture(): string {
    const root = mkdtempSync(join(tmpdir(), 'test-location-'));
    fixtureRoot = root;
    return root;
}

function write(root: string, relPath: string, content = '\n'): void {
    const full = join(root, relPath);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, 'utf8');
}

/** A minimal package with src/, like the real workspace packages. */
function writePackage(root: string, name: string): void {
    write(root, `${name}/package.json`, JSON.stringify({ name, private: true }));
    write(root, `${name}/src/index.ts`, 'export {};\n');
}

function git(root: string, args: readonly string[]): string {
    return execFileSync('git', ['-c', 'user.email=guard@test', '-c', 'user.name=guard', ...args], {
        cwd: root,
        encoding: 'utf8'
    });
}

afterEach(() => {
    if (fixtureRoot) {
        rmSync(fixtureRoot, { recursive: true, force: true });
        fixtureRoot = null;
    }
});

describe('check-new-test-location', () => {
    it('fails when a new test lands outside <package>/test/ and is not on the list', () => {
        const verdict = evaluate({
            outOfPlace: ['apps/demo/src/new-thing.test.ts'],
            frozen: [],
            base: [],
            baseHasList: true
        });
        expect(verdict.ok).toBe(false);
        expect(verdict.failures.join('\n')).toContain('apps/demo/src/new-thing.test.ts');
        expect(verdict.failures.join('\n')).toContain('<package>/test/');
    });

    it('passes when new tests live in the package test/ folder', () => {
        const root = makeFixture();
        writePackage(root, 'apps/demo');
        write(root, 'apps/demo/src/kept.ts');
        write(root, 'apps/demo/test/kept.test.ts');
        write(root, 'apps/demo/test/kept.render.test.tsx');
        const out = findOutOfPlaceTests({ repoRoot: root });
        expect(out).toEqual([]);
        expect(evaluate({ outOfPlace: out, frozen: [], base: [], baseHasList: true }).ok).toBe(
            true
        );
    });

    it('exempts packages without src/ (apps/e2e style) and the integration test folders', () => {
        const root = makeFixture();
        writePackage(root, 'apps/demo');
        write(root, 'apps/e2e/package.json', JSON.stringify({ name: 'e2e', private: true }));
        write(root, 'apps/e2e/tests/whole-journey.spec.ts');
        write(root, 'apps/demo/src/lib/helper.test.ts');
        // The web integration harness keeps its tests in a test/ folder beside
        // its code; that folder is exempt even though it is not the package's
        // own test/ directory.
        write(root, 'apps/web/package.json', JSON.stringify({ name: 'web', private: true }));
        write(root, 'apps/web/src/index.ts');
        write(root, 'apps/web/integrations/csp/test/collect.test.ts');
        write(root, 'apps/web/integrations/csp/src/collect.ts');
        expect(packagesWithSrc({ repoRoot: root })).toEqual([
            join(root, 'apps/demo'),
            join(root, 'apps/web')
        ]);
        expect(findOutOfPlaceTests({ repoRoot: root })).toEqual([
            'apps/demo/src/lib/helper.test.ts'
        ]);
    });

    it('fails on a frozen entry whose file no longer exists, telling the reader to prune', () => {
        const verdict = evaluate({
            outOfPlace: ['apps/demo/src/still-here.test.ts'],
            frozen: ['apps/demo/src/gone.test.ts', 'apps/demo/src/still-here.test.ts'],
            base: ['apps/demo/src/gone.test.ts', 'apps/demo/src/still-here.test.ts'],
            baseHasList: true
        });
        expect(verdict.ok).toBe(false);
        expect(verdict.failures.join('\n')).toContain('--prune');
        expect(verdict.failures.join('\n')).toContain('apps/demo/src/gone.test.ts');
    });

    it('fails when an entry is swapped for a new one with the same total', () => {
        // One old entry removed, one new file added: totals match, sets do not.
        const verdict = evaluate({
            outOfPlace: ['apps/demo/src/brand-new.test.ts'],
            frozen: ['apps/demo/src/brand-new.test.ts', 'apps/demo/src/old-one.test.ts'],
            base: ['apps/demo/src/old-one.test.ts'],
            baseHasList: true
        });
        expect(verdict.ok).toBe(false);
        expect(verdict.failures.join('\n')).toContain('--prune');
        expect(verdict.failures.join('\n')).toContain('only shrinks');
    });

    it('fails when an old test moves to a different wrong place', () => {
        // The old location left the list, the new wrong location can never
        // enter it (it was not on the base list), so the move fails.
        const verdict = evaluate({
            outOfPlace: ['apps/demo/src/lib/moved-here.test.ts'],
            frozen: ['apps/demo/src/old-spot.test.ts'],
            base: ['apps/demo/src/old-spot.test.ts'],
            baseHasList: true
        });
        expect(verdict.ok).toBe(false);
        expect(verdict.failures.join('\n')).toContain('apps/demo/src/lib/moved-here.test.ts');
    });

    it('fails closed when the baseline cannot be read', () => {
        const root = makeFixture();
        git(root, ['init', '-q']);
        write(root, 'README.md');
        git(root, ['add', '.']);
        git(root, ['commit', '-q', '-m', 'init']);
        expect(() =>
            readBaseList({
                repoRoot: root,
                baselineSha: 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef'
            })
        ).toThrow(/failing closed/);
    });

    it('passes on the PR that creates the list (base has no list file)', () => {
        const root = makeFixture();
        git(root, ['init', '-q']);
        write(root, 'README.md');
        git(root, ['add', '.']);
        git(root, ['commit', '-q', '-m', 'base without the list']);
        // Without CI_BASELINE_SHA the guard diffs against the merge-base with
        // origin/staging; the fixture recreates that ref as a plain branch so
        // the baseline resolves exactly as it does in the real repo.
        git(root, ['branch', 'origin/staging']);
        const { entries, baseHasList } = readBaseList({ repoRoot: root });
        expect(baseHasList).toBe(false);
        expect(entries).toEqual([]);
        const verdict = evaluate({
            outOfPlace: ['apps/demo/src/legacy.test.ts'],
            frozen: ['apps/demo/src/legacy.test.ts'],
            base: entries,
            baseHasList
        });
        expect(verdict.ok).toBe(true);
    });

    it('prune removes stale entries and keeps the living ones', () => {
        const root = makeFixture();
        writePackage(root, 'apps/demo');
        write(root, 'apps/demo/src/kept.test.ts');
        write(
            root,
            ALLOWLIST_PATH,
            JSON.stringify(
                {
                    $comment: 'frozen',
                    paths: ['apps/demo/src/kept.test.ts', 'apps/demo/src/gone.test.ts']
                },
                null,
                4
            )
        );
        const removed = pruneFrozenList({ repoRoot: root });
        expect(removed).toBe(1);
        const rewritten: unknown = JSON.parse(readFileSync(join(root, ALLOWLIST_PATH), 'utf8'));
        expect(rewritten).toEqual({
            $comment: 'frozen',
            paths: ['apps/demo/src/kept.test.ts']
        });
    });
});
