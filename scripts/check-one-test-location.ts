/**
 * @file check-one-test-location.ts
 * @description HOS-2807 (F6, T-6.6, HOS-2864). One module, one test location.
 *
 * `apps/admin` keeps tests in two trees (`test/**`, which mirrors `src/`, and colocated
 * `src/**\/__tests__`), and `apps/web` nests `test/**` by feature. Report 04 found the
 * same component tested from two directories (pairs A6-A9, A13, A14): two files, two
 * mock blocks, two collects, and assertions that drift apart. This guard fails when a
 * module gains tests in a second directory.
 *
 * ## The rule
 *
 * For every `*.test.ts(x)` under `apps/{admin,web}/{src,test}`:
 *
 * 1. Its STEM is the file name up to the first dot
 *    (`EntityCreatePageBase.api-errors.test.tsx` -> `EntityCreatePageBase`).
 * 2. Its SUBJECTS are the modules it names whose own stem equals that stem. A module is
 *    named by any string literal that is a path: `./x`, `../x`, `@/x` (the app's `src/`)
 *    or `src/x` (the app root). That covers `import ... from`, `import()` and
 *    `readFileSync(resolve(__dirname, '...'))` source reads alike. A subject is the
 *    repo-relative directory plus the stem, so `Foo.client.tsx`, `Foo.astro` and
 *    `Foo.module.css` are one subject, `dir/Foo`; a trailing `/index` names its directory.
 * 3. Not a subject: the path of `vi.mock()`, `vi.doMock()`, `vi.unmock()` and
 *    `typeof import()` (mocked or only typed, not under test), and anything named by a
 *    `*.guard.test.ts(x)` file (a structural rule over other files, not their tests).
 * 4. A subject whose test files live in TWO OR MORE directories is a violation. Several
 *    files in one directory (`X.test.tsx` + `X.render.test.tsx`) are one location.
 *
 * ## Allowlist (frozen, shrink-only)
 *
 * `scripts/guards/one-test-location-allowlist.json` lists the subjects allowed to keep
 * two locations, each with its exact files and a reason. The guard fails when:
 *
 * - a violation is not in the allowlist, or its files differ from the entry;
 * - an entry no longer matches a violation (the pair was merged: remove the entry);
 * - the list holds more entries than {@link ALLOWLIST_CEILING} (the list may not grow;
 *   lower the ceiling when an entry is removed).
 *
 * ## Fail-closed scanning
 *
 * Each scanned root (`apps/admin/src`, `apps/admin/test`, `apps/web/src`, `apps/web/test`)
 * must exist, and the total must reach {@link MIN_SCANNED_FILES}: a moved tree or a wrong
 * cwd is an error, never a clean pass.
 *
 * ## What it cannot see
 *
 * - A test that names its subject only through a computed path (`join(dir, name)`) or a
 *   bare package specifier.
 * - A test whose file stem differs from its subject's (`views-column.test.tsx` testing
 *   `createPostsColumns`): those are near-duplicates by content, not by subject.
 * - Two tests of one subject inside the same directory (allowed by design).
 * - A test that both mocks a module and names it in a plain string: the string counts.
 * - Packages other than `apps/admin` and `apps/web`.
 *
 * Exit codes: 0 = clean; 1 = a violation or an untrustworthy scan.
 */

import type { Dirent } from 'node:fs';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, posix, relative } from 'node:path';
import { stripComments } from './check-permissive-status-asserts.js';
import { invokedDirectly } from './lib/invoked-directly.js';

/** Apps scanned, repo-relative. */
export const APPS = ['apps/admin', 'apps/web'] as const;

/** Test roots inside each app. */
export const TEST_ROOTS = ['src', 'test'] as const;

/** Allowlist path, repo-relative. */
export const ALLOWLIST_PATH = 'scripts/guards/one-test-location-allowlist.json';

/**
 * The allowlist size it was frozen at. The guard fails when the list is longer. Lower it
 * in the same PR that removes an entry; never raise it.
 */
export const ALLOWLIST_CEILING = 0;

/** Fewer test files than this means the roots moved (~2200 today). */
export const MIN_SCANNED_FILES = 1500;

/** Directory names never walked. */
export const SKIPPED_DIRS: ReadonlySet<string> = new Set([
    'node_modules',
    'dist',
    '.turbo',
    '.astro',
    '.output',
    'coverage'
]);

/** A test file, repo-relative. */
export const TEST_FILE = /\.test\.tsx?$/;

const STRING_LITERAL = /(['"`])((?:\.\.?\/|@\/|src\/)[^'"`\s$]*)\1/g;

/** A path that is mocked or only typed is not under test: `vi.mock('x')`, `typeof import('x')`. */
const NOT_UNDER_TEST =
    /\b(?:vi\s*\.\s*(?:mock|doMock|unmock|doUnmock)\s*\(|typeof\s+import\s*\()\s*(['"`])[^'"`]*\1/g;

/** A structural guard over other files (`*.guard.test.ts`) is not a location of their tests. */
export const GUARD_TEST_FILE = /\.guard\.test\.tsx?$/;

/** One allowlist entry. */
export interface AllowlistEntry {
    /** Repo-relative subject path, without extension. */
    readonly subject: string;
    /** The test files, sorted, repo-relative. */
    readonly files: readonly string[];
    /** Why the two locations stay. */
    readonly reason: string;
}

/** The allowlist file. */
export interface Allowlist {
    readonly entries: readonly AllowlistEntry[];
}

/** A subject tested from two or more directories. */
export interface Violation {
    readonly subject: string;
    readonly files: readonly string[];
}

/**
 * The stem of a test file: its name up to the first dot.
 *
 * @param input.path - Any path
 */
export function fileStem({ path }: { readonly path: string }): string {
    const base = posix.basename(path);
    const dot = base.indexOf('.');
    return dot === -1 ? base : base.slice(0, dot);
}

/**
 * The repo-relative subjects a test file names (see the file header, rule 2).
 *
 * @param input.file - Repo-relative test path (`apps/<app>/...`)
 * @param input.source - Its contents
 * @returns Sorted, unique subject paths
 */
export function subjectsOf({
    file,
    source
}: {
    readonly file: string;
    readonly source: string;
}): readonly string[] {
    if (GUARD_TEST_FILE.test(file)) return [];
    const stem = fileStem({ path: file });
    const app = file.split('/').slice(0, 2).join('/');
    const dir = posix.dirname(file);
    const found = new Set<string>();
    for (const match of stripComments({ source })
        .replace(NOT_UNDER_TEST, '')
        .matchAll(STRING_LITERAL)) {
        const spec = match[2].replace(/\/index(?:\.[^/]*)?$/, '');
        const named = fileStem({ path: spec });
        if (named !== stem) continue;
        let resolved: string;
        if (spec.startsWith('@/')) resolved = posix.join(app, 'src', spec.slice(2));
        else if (spec.startsWith('src/')) resolved = posix.join(app, spec);
        else resolved = posix.join(dir, spec);
        resolved = posix.join(posix.dirname(resolved), named);
        found.add(resolved);
    }
    return [...found].sort();
}

function walk({
    dir,
    rootDir,
    files
}: {
    readonly dir: string;
    readonly rootDir: string;
    readonly files: string[];
}): void {
    const entries: Dirent[] = readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
            if (!SKIPPED_DIRS.has(entry.name)) walk({ dir: full, rootDir, files });
        } else if (TEST_FILE.test(entry.name)) {
            files.push(relative(rootDir, full).split('\\').join('/'));
        }
    }
}

/**
 * Lists every test file under the scanned roots. Fails closed.
 *
 * @param input.rootDir - Repo root
 * @param input.minFiles - Floor on the total
 * @throws {Error} When a root is missing or the total is under the floor
 */
export function listTestFiles({
    rootDir,
    minFiles
}: {
    readonly rootDir: string;
    readonly minFiles: number;
}): readonly string[] {
    const files: string[] = [];
    for (const app of APPS) {
        for (const root of TEST_ROOTS) {
            const dir = join(rootDir, app, root);
            if (!existsSync(dir)) {
                throw new Error(
                    `check-one-test-location: ${app}/${root} does not exist. The scanned roots moved or the cwd is wrong.`
                );
            }
            walk({ dir, rootDir, files });
        }
    }
    if (files.length < minFiles) {
        throw new Error(
            `check-one-test-location: only ${files.length} test file(s) under ${APPS.join(', ')}, expected at least ${minFiles}. This is not a clean tree.`
        );
    }
    return files.sort();
}

/**
 * Groups test files by subject and keeps the subjects tested from 2+ directories.
 *
 * @param input.sources - Repo-relative test path to its contents
 * @returns Violations sorted by subject, files sorted
 */
export function findViolations({
    sources
}: {
    readonly sources: ReadonlyMap<string, string>;
}): readonly Violation[] {
    const bySubject = new Map<string, Set<string>>();
    for (const [file, source] of sources) {
        for (const subject of subjectsOf({ file, source })) {
            const set = bySubject.get(subject) ?? new Set<string>();
            set.add(file);
            bySubject.set(subject, set);
        }
    }
    const violations: Violation[] = [];
    for (const [subject, set] of bySubject) {
        const files = [...set].sort();
        const dirs = new Set(files.map((f) => posix.dirname(f)));
        if (dirs.size >= 2) violations.push({ subject, files });
    }
    return violations.sort((a, b) => a.subject.localeCompare(b.subject));
}

/** Verdict of comparing violations with the allowlist. */
export interface Comparison {
    /** Violations with no entry, or whose files differ from the entry. */
    readonly unlisted: readonly Violation[];
    /** Entries that match no violation any more. */
    readonly stale: readonly AllowlistEntry[];
    /** Set when the list is longer than the ceiling. */
    readonly ceilingBreach: string | null;
}

/**
 * Compares violations with the allowlist and its ceiling.
 *
 * @param input.violations - Observed violations
 * @param input.allowlist - The committed allowlist
 * @param input.ceiling - The frozen maximum number of entries
 */
export function compareToAllowlist({
    violations,
    allowlist,
    ceiling
}: {
    readonly violations: readonly Violation[];
    readonly allowlist: Allowlist;
    readonly ceiling: number;
}): Comparison {
    const key = (files: readonly string[]): string => [...files].sort().join('\n');
    const listed = new Map(allowlist.entries.map((e) => [e.subject, key(e.files)]));
    const unlisted = violations.filter((v) => listed.get(v.subject) !== key(v.files));
    const live = new Map(violations.map((v) => [v.subject, key(v.files)]));
    const stale = allowlist.entries.filter((e) => live.get(e.subject) !== key(e.files));
    const ceilingBreach =
        allowlist.entries.length > ceiling
            ? `the allowlist holds ${allowlist.entries.length} entries, its ceiling is ${ceiling}`
            : null;
    return { unlisted, stale, ceilingBreach };
}

/**
 * Reads the allowlist. A missing file is an error, never an empty list.
 *
 * @param input.rootDir - Repo root
 * @throws {Error} When the file is missing or malformed
 */
export function readAllowlist({ rootDir }: { readonly rootDir: string }): Allowlist {
    const path = join(rootDir, ALLOWLIST_PATH);
    if (!existsSync(path))
        throw new Error(`check-one-test-location: ${ALLOWLIST_PATH} is missing.`);
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
    if (
        typeof parsed !== 'object' ||
        parsed === null ||
        !('entries' in parsed) ||
        !Array.isArray(parsed.entries)
    ) {
        throw new Error(`check-one-test-location: ${ALLOWLIST_PATH} has no "entries" array.`);
    }
    return parsed as Allowlist;
}

/**
 * CLI entry.
 *
 * @param input.rootDir - Repo root
 * @param input.minFiles - Floor on scanned files (tests pass a small one)
 * @param input.ceiling - Allowlist ceiling (tests pass their own)
 * @returns The process exit code
 */
export function run({
    rootDir,
    minFiles = MIN_SCANNED_FILES,
    ceiling = ALLOWLIST_CEILING
}: {
    readonly rootDir: string;
    readonly minFiles?: number;
    readonly ceiling?: number;
}): number {
    let files: readonly string[];
    let allowlist: Allowlist;
    try {
        files = listTestFiles({ rootDir, minFiles });
        allowlist = readAllowlist({ rootDir });
    } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        return 1;
    }
    const sources = new Map(files.map((f) => [f, readFileSync(join(rootDir, f), 'utf8')]));
    const violations = findViolations({ sources });
    const { unlisted, stale, ceilingBreach } = compareToAllowlist({
        violations,
        allowlist,
        ceiling
    });
    if (unlisted.length === 0 && stale.length === 0 && ceilingBreach === null) {
        console.log(
            `check-one-test-location: OK, ${files.length} test file(s) scanned, ${violations.length} allowlisted subject(s) tested in two locations.`
        );
        return 0;
    }
    for (const v of unlisted) {
        console.error(`  TWO LOCATIONS  ${v.subject}\n    ${v.files.join('\n    ')}`);
    }
    for (const s of stale) {
        console.error(
            `  STALE ENTRY  ${s.subject}: no longer tested from exactly these files. Remove the entry and lower ALLOWLIST_CEILING.`
        );
    }
    if (ceilingBreach) console.error(`  LIST GREW  ${ceilingBreach}`);
    console.error(
        `\nERROR: a module is tested from one directory only (HOS-2864). Merge the files into one, keeping the union of the assertions (admin: test/ mirrors src/). The allowlist ${ALLOWLIST_PATH} only shrinks.`
    );
    return 1;
}

if (invokedDirectly(import.meta.url)) {
    process.exit(run({ rootDir: process.cwd() }));
}
