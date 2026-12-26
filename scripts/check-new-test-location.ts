/**
 * @file check-new-test-location.ts
 * @description HOS-3703 (F3.83) — new tests live in `<package>/test/`.
 *
 * In a workspace package that has a `src/` directory, every `*.test.ts(x)`
 * and `*.spec.ts(x)` file must live under the package's own `test/` folder.
 * Packages without `src/` (`apps/e2e` ships Playwright specs from `tests/`)
 * are exempt by construction, and so are the non-package trees `scripts/`
 * and `docs/` (they are never scanned) and the integration harnesses
 * `apps/web/integrations/<name>/test/`, which already sit in a `test/` folder
 * beside their code.
 *
 * ## The frozen list
 *
 * About 530 tests were OUT of place when the rule was written. Moving them
 * all at once would bury every other diff, so they are frozen in
 * {@link ALLOWLIST_PATH} — a shrink-only list:
 *
 * 1. an out-of-place test NOT on the list fails (the message names the
 *    package's `test/` folder);
 * 2. a list entry that was not on the BASE branch's list fails, even when
 *    the total is unchanged (swapping one entry for another is growth in
 *    disguise), and so does moving an old test to a different wrong place.
 *
 * Both compare SETS, never totals. A list entry whose file no longer exists
 * is only REPORTED, with the command that removes it
 * (`pnpm check:new-test-location -- --prune`): failing on it would break every
 * open branch each time another one deletes an old test.
 *
 * The base list is read with `git show` from `CI_BASELINE_SHA` (the same
 * variable the two Guards jobs resolve). Only when the variable is unset or
 * empty, as in a local run, the merge-base with {@link BASE_REF} is used. A
 * baseline that is set but cannot be read fails closed. The only exception is
 * the pull request that CREATES the list: the base has no such file, so check
 * (2) is skipped for that PR.
 *
 * `--prune` rewrites the list without entries whose files are gone; any
 * sheet that deletes or moves old tests runs it in its own PR.
 *
 * Exit codes: 0 = clean; 1 = a violation, an unreadable baseline, or an
 * untrustworthy scan.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The frozen list, repo-relative. */
export const ALLOWLIST_PATH = 'scripts/guards/test-location-allowlist.json';

/** The ref the local baseline fallback diffs against. */
export const BASE_REF = 'origin/staging';

/** Test files the rule watches. */
const TEST_FILE = /\.(?:test|spec)\.tsx?$/;

const IGNORED_DIRS = new Set(['node_modules', 'dist', '.turbo', '.tanstack', 'coverage']);

/** Directory names that are always workspace roots. */
const WORKSPACE_ROOTS = ['apps', 'packages'] as const;

/**
 * Out-of-place tests that already sit in a `test/` folder beside their code
 * (the integration harnesses) and stay exempt.
 */
const EXEMPT_DIR = /(^|\/)apps\/web\/integrations\/[^/]+\/test\//;

/** One verdict of the frozen-list check. */
export interface FrozenListVerdict {
    readonly ok: boolean;
    /** Human-readable failures, each naming files and the fix. */
    readonly failures: readonly string[];
    /** Worth telling the reader, never a reason to fail. */
    readonly notices: readonly string[];
}

/** Inputs of the pure frozen-list comparison. */
export interface EvaluateInput {
    /** Out-of-place tests found on disk now, repo-relative, sorted. */
    readonly outOfPlace: readonly string[];
    /** The frozen list. */
    readonly frozen: readonly string[];
    /** The base branch's frozen list (empty when the base has no list). */
    readonly base: readonly string[];
    /** Whether the base branch HAS the list file at all. */
    readonly baseHasList: boolean;
}

/**
 * Workspace packages the rule covers: every directory under `apps/` and
 * `packages/` that has a `package.json` AND a `src/` directory. Packages
 * without `src/` (`apps/e2e`) are exempt by construction.
 *
 * @param input.repoRoot - Absolute repository root
 */
export function packagesWithSrc({ repoRoot }: { readonly repoRoot: string }): readonly string[] {
    const out: string[] = [];
    for (const rootName of WORKSPACE_ROOTS) {
        const rootDir = join(repoRoot, rootName);
        if (!existsSync(rootDir)) continue;
        for (const entry of readdirSync(rootDir, { withFileTypes: true })) {
            if (!entry.isDirectory()) continue;
            const pkgDir = join(rootDir, entry.name);
            if (existsSync(join(pkgDir, 'package.json')) && existsSync(join(pkgDir, 'src'))) {
                out.push(pkgDir);
            }
        }
    }
    return out.sort();
}

/**
 * Every out-of-place test in packages with `src/`: test files NOT under the
 * package's `test/` folder and not covered by {@link EXEMPT_DIR}.
 *
 * @param input.repoRoot - Absolute repository root
 * @returns Repo-relative posix paths, sorted
 */
export function findOutOfPlaceTests({
    repoRoot
}: {
    readonly repoRoot: string;
}): readonly string[] {
    const out: string[] = [];
    const walk = (dir: string, pkgDir: string): void => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            if (entry.isDirectory()) {
                if (IGNORED_DIRS.has(entry.name)) continue;
                if (dir === pkgDir && entry.name === 'test') continue;
                walk(join(dir, entry.name), pkgDir);
            } else if (TEST_FILE.test(entry.name)) {
                out.push(join(dir, entry.name));
            }
        }
    };
    for (const pkgDir of packagesWithSrc({ repoRoot })) walk(pkgDir, pkgDir);
    return out
        .map((file) => relative(repoRoot, file).split(sep).join('/'))
        .filter((file) => !EXEMPT_DIR.test(file))
        .sort();
}

/** Parses and validates the list file shape: `{ $comment?, paths: string[] }`. */
function assertPathList(parsed: unknown): readonly string[] {
    if (
        typeof parsed !== 'object' ||
        parsed === null ||
        !('paths' in parsed) ||
        !Array.isArray((parsed as { paths: unknown }).paths)
    ) {
        throw new Error(`check-new-test-location: list file has no "paths" array`);
    }
    return (parsed as { paths: readonly unknown[] }).paths.map(String).sort();
}

/**
 * The frozen list, or an empty list when the file does not exist yet.
 *
 * @param input.repoRoot - Absolute repository root
 */
export function readFrozenList({ repoRoot }: { readonly repoRoot: string }): readonly string[] {
    const path = join(repoRoot, ALLOWLIST_PATH);
    if (!existsSync(path)) return [];
    return assertPathList(JSON.parse(readFileSync(path, 'utf8')));
}

/**
 * Compares the frozen list against what is on disk and what the base had.
 * Pure: every check is a set comparison, never a length comparison.
 *
 * @param input - See {@link EvaluateInput}
 */
export function evaluate(input: EvaluateInput): FrozenListVerdict {
    const failures: string[] = [];
    const notices: string[] = [];
    const current = new Set(input.outOfPlace);
    const frozen = new Set(input.frozen);
    const base = new Set(input.base);

    const unlisted = [...current].filter((file) => !frozen.has(file));
    if (unlisted.length > 0) {
        failures.push(
            [
                `${unlisted.length} out-of-place test(s) are not on the frozen list — new tests belong in <package>/test/:`,
                ...unlisted.map((file) => `  ${file}`)
            ].join('\n')
        );
    }

    const stale = [...frozen].filter((file) => !current.has(file));
    if (stale.length > 0) {
        notices.push(
            [
                `${stale.length} frozen list entr(ies) no longer exist — run \`pnpm check:new-test-location -- --prune\` to remove them:`,
                ...stale.map((file) => `  ${file}`)
            ].join('\n')
        );
    }

    if (input.baseHasList) {
        const notInBase = [...frozen].filter((file) => !base.has(file));
        if (notInBase.length > 0) {
            failures.push(
                [
                    `${notInBase.length} frozen list entr(ies) were not on the base branch's list — the frozen list only shrinks, so adding entries (even swapping one for another) is not allowed:`,
                    ...notInBase.map((file) => `  ${file}`)
                ].join('\n')
            );
        }
    }

    return { ok: failures.length === 0, failures, notices };
}

/**
 * Reads the base branch's list from git, falling back to the merge-base with
 * {@link BASE_REF} when no baseline SHA is given. Fails closed on any git
 * error except "the base has no such file", which is the creating-PR
 * exception.
 *
 * @param input.repoRoot - Absolute repository root
 * @param input.baselineSha - Optional explicit baseline commit
 * @throws {Error} When the baseline cannot be resolved or read
 */
export function readBaseList({
    repoRoot,
    baselineSha
}: {
    readonly repoRoot: string;
    readonly baselineSha?: string;
}): { readonly entries: readonly string[]; readonly baseHasList: boolean } {
    const sha =
        baselineSha === undefined || baselineSha === ''
            ? execFileSync('git', ['merge-base', 'HEAD', BASE_REF], {
                  cwd: repoRoot,
                  encoding: 'utf8'
              }).trim()
            : baselineSha;
    // A nonexistent SHA and a missing path can produce overlapping git error
    // text, so the commit is resolved first: an unresolvable baseline fails
    // closed, while a valid commit without the list file is the creating-PR
    // exception.
    try {
        execFileSync('git', ['rev-parse', '--verify', '--quiet', `${sha}^{commit}`], {
            cwd: repoRoot,
            encoding: 'utf8'
        });
    } catch (error) {
        const stderr = error instanceof Error ? error.message : String(error);
        throw new Error(
            `check-new-test-location: baseline ${sha} is not a resolvable commit — failing closed (${stderr.trim().split('\n')[0]})`
        );
    }
    let shown: string;
    try {
        shown = execFileSync('git', ['show', `${sha}:${ALLOWLIST_PATH}`], {
            cwd: repoRoot,
            encoding: 'utf8',
            maxBuffer: 64 * 1024 * 1024
        });
    } catch (error) {
        const stderr = error instanceof Error ? error.message : String(error);
        // git worded the missing-path error two ways over its releases
        // ("does not exist in" and, when the file sits in the working tree,
        // "exists on disk, but not in"); both mean the base predates the list.
        if (stderr.includes('does not exist in') || stderr.includes('exists on disk, but not in')) {
            return { entries: [], baseHasList: false };
        }
        throw new Error(
            `check-new-test-location: cannot read ${ALLOWLIST_PATH} from baseline ${sha} — failing closed (${stderr.trim().split('\n')[0]})`
        );
    }
    return { entries: assertPathList(JSON.parse(shown)), baseHasList: true };
}

/**
 * Removes frozen-list entries whose files no longer exist and rewrites the
 * list in place.
 *
 * @param input.repoRoot - Absolute repository root
 * @returns How many entries were removed
 */
export function pruneFrozenList({ repoRoot }: { readonly repoRoot: string }): number {
    const path = join(repoRoot, ALLOWLIST_PATH);
    if (!existsSync(path)) return 0;
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
    const entries = assertPathList(parsed);
    const kept = entries.filter((entry) => existsSync(join(repoRoot, entry)));
    const comment =
        typeof parsed === 'object' && parsed !== null && '$comment' in parsed
            ? (parsed as { $comment: string }).$comment
            : undefined;
    writeFileSync(path, `${JSON.stringify({ $comment: comment, paths: kept }, null, 4)}\n`, 'utf8');
    return entries.length - kept.length;
}

/**
 * Runs the whole check on one repository: scans the tree, reads the frozen
 * list and compares it with the baseline's.
 *
 * @param input.repoRoot - Absolute repository root
 * @param input.baselineSha - Value of `CI_BASELINE_SHA`, if any
 * @throws {Error} When the baseline cannot be resolved or read
 */
export function runCheck({
    repoRoot,
    baselineSha
}: {
    readonly repoRoot: string;
    readonly baselineSha?: string;
}): FrozenListVerdict & { readonly summary: string } {
    const outOfPlace = findOutOfPlaceTests({ repoRoot });
    const frozen = readFrozenList({ repoRoot });
    const { entries, baseHasList } = readBaseList({ repoRoot, baselineSha });
    const baseSummary = baseHasList ? `${entries.length} on the base` : 'no list on the base';
    return {
        ...evaluate({ outOfPlace, frozen, base: entries, baseHasList }),
        summary: `${outOfPlace.length} out-of-place test(s), ${frozen.length} frozen entries, ${baseSummary}`
    };
}

/** Runs the guard and prints the verdict; exit 1 when it fails. */
function main(): void {
    const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
    if (process.argv.includes('--prune')) {
        const removed = pruneFrozenList({ repoRoot });
        console.log(
            removed === 0
                ? 'check-new-test-location: prune — nothing to remove'
                : `check-new-test-location: prune — removed ${removed} stale entr(ies) from ${ALLOWLIST_PATH}`
        );
        return;
    }
    if (packagesWithSrc({ repoRoot }).length === 0) {
        console.error('check-new-test-location: no package with src/ found — failing closed');
        process.exit(1);
    }
    const verdict = runCheck({ repoRoot, baselineSha: process.env.CI_BASELINE_SHA });
    for (const notice of verdict.notices) console.log(`NOTICE: ${notice}`);
    if (verdict.ok) {
        console.log(`check-new-test-location: OK — ${verdict.summary}`);
        return;
    }
    console.error('check-new-test-location: FAIL');
    for (const failure of verdict.failures) console.error(failure);
    process.exit(1);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    main();
}
