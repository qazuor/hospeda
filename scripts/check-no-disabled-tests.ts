/**
 * @file check-no-disabled-tests.ts
 * @description HOS-2801 (F0, T-0.7). Fails CI when a unit test file isolates or
 * disables tests: `.only(` anywhere, or a hard `.skip(` (`describe.skip`,
 * `it.skip`, `test.skip`, ...). Conditional skips (`it.skipIf(...)`) are fine
 * and are not matched, because `.skip(` needs the paren right after `skip`.
 *
 * ## Why it replaces the inline grep
 *
 * The old CI step grepped `apps/*\/test` and `packages/*\/test` for
 * `*.test.ts` only. Hard skips in `.tsx` files, and tests living outside a
 * `test/` directory, passed it. This scan covers `*.test.{ts,tsx}` and
 * `*.spec.{ts,tsx}` under `apps/**`, `packages/**` and `scripts/__tests__/**`.
 *
 * ## Scope
 *
 * `apps/e2e` is excluded: it holds Playwright specs whose `test.skip` /
 * `test.fixme` patterns are owned by `check-no-unconditional-fixme`.
 *
 * ## Allowlist
 *
 * `ALLOWLIST` is FROZEN and SHRINK-ONLY. It names the `.tsx` files whose hard
 * skips predate this guard. Adding an entry is a reviewed edit to this file and
 * should never happen: fix or delete the test instead. An entry whose file no
 * longer has a hard skip is itself a violation, so the list can only get shorter.
 * All current entries are resolved by HOS-2804 (F3, T-3.2).
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

/** Roots scanned, relative to the repo root. */
export const SCAN_ROOTS = ['apps', 'packages', 'scripts/__tests__'] as const;

/** Directory prefixes (repo-relative, `/`-separated) that are never scanned. */
export const EXCLUDED_PREFIXES = ['apps/e2e'] as const;

const SKIPPED_DIRS = new Set([
    'dist',
    ['node', 'modules'].join('_'),
    '.turbo',
    '.astro',
    '.output'
]);
const TEST_FILE = /\.(test|spec)\.tsx?$/;

/** Fewer test files than this means the scan roots moved: not a clean tree. */
export const MIN_SCANNED_FILES = 1000;

/**
 * Frozen, shrink-only list of files allowed to keep hard skips, each with the
 * reason it is still here.
 */
export const ALLOWLIST: Readonly<Record<string, string>> = {
    'apps/admin/test/smoke/accommodations.smoke.test.tsx':
        'one it.skip on the gallery page smoke; resolved by HOS-2804 (F3, T-3.2)',
    'apps/web/test/components/shared/cards/ReviewCard.react.test.tsx':
        'describe.skip of the Badge migration suite; resolved by HOS-2804 (F3, T-3.2)',
    'packages/feedback/test/components/FeedbackFAB.test.tsx':
        'two describe.skip FeedbackFAB suites; resolved by HOS-2804 (F3, T-3.2)',
    'packages/feedback/test/e2e/fab-minimize.test.tsx':
        'three describe.skip localStorage suites; resolved by HOS-2804 (F3, T-3.2)'
};

/** One offending line. */
export interface Violation {
    readonly file: string;
    readonly line: number;
    readonly kind: 'only' | 'skip';
    readonly snippet: string;
}

const ONLY = /\.only\s*\(/;
const SKIP = /\.skip\s*\(/;

/**
 * Finds `.only(` and hard `.skip(` in one file. Whole-line comments are ignored.
 *
 * @param input.file - Repo-relative path, echoed in the result
 * @param input.source - File contents
 * @returns One violation per offending line
 */
export function findDisabledTests({
    file,
    source
}: {
    readonly file: string;
    readonly source: string;
}): readonly Violation[] {
    const out: Violation[] = [];
    let inBlockComment = false;
    source.split('\n').forEach((raw, index) => {
        const text = raw.trim();
        if (inBlockComment) {
            if (text.includes('*/')) inBlockComment = false;
            return;
        }
        if (text.startsWith('/*')) {
            if (!text.includes('*/')) inBlockComment = true;
            return;
        }
        if (text.startsWith('//') || text.startsWith('*')) return;
        const kind = ONLY.test(text) ? 'only' : SKIP.test(text) ? 'skip' : null;
        if (kind) out.push({ file, line: index + 1, kind, snippet: text.slice(0, 120) });
    });
    return out;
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
    let entries: import('node:fs').Dirent[];
    try {
        entries = readdirSync(dir, { withFileTypes: true });
    } catch {
        return;
    }
    for (const entry of entries) {
        const full = join(dir, entry.name);
        const rel = relative(rootDir, full).split('\\').join('/');
        if (entry.isDirectory()) {
            if (SKIPPED_DIRS.has(entry.name)) continue;
            if (EXCLUDED_PREFIXES.some((p) => rel === p || rel.startsWith(`${p}/`))) continue;
            walk({ dir: full, rootDir, files });
        } else if (TEST_FILE.test(entry.name)) {
            files.push(rel);
        }
    }
}

/** Result of scanning a tree. */
export interface ScanResult {
    readonly scannedFiles: number;
    readonly violations: readonly Violation[];
    /** Allowlisted files that no longer have a hard skip (must be removed). */
    readonly staleAllowlist: readonly string[];
}

/**
 * Scans a repo tree.
 *
 * @param input.rootDir - Repo root
 * @param input.allowlist - Files allowed to keep hard skips (never `.only`)
 */
export function scanRepo({
    rootDir,
    allowlist = ALLOWLIST
}: {
    readonly rootDir: string;
    readonly allowlist?: Readonly<Record<string, string>>;
}): ScanResult {
    const files: string[] = [];
    for (const root of SCAN_ROOTS) walk({ dir: join(rootDir, root), rootDir, files });

    const violations: Violation[] = [];
    const seenAllowlisted = new Set<string>();
    for (const file of files) {
        const found = findDisabledTests({
            file,
            source: readFileSync(join(rootDir, file), 'utf8')
        });
        for (const v of found) {
            if (v.kind === 'skip' && Object.hasOwn(allowlist, file)) {
                seenAllowlisted.add(file);
                continue;
            }
            violations.push(v);
        }
    }
    const staleAllowlist = Object.keys(allowlist).filter((f) => !seenAllowlisted.has(f));
    return { scannedFiles: files.length, violations, staleAllowlist };
}

/**
 * CLI entry.
 *
 * @param input.rootDir - Repo root
 * @returns The process exit code
 */
export function run({ rootDir }: { readonly rootDir: string }): number {
    const result = scanRepo({ rootDir });
    if (result.scannedFiles < MIN_SCANNED_FILES) {
        console.error(
            `check-no-disabled-tests: only ${result.scannedFiles} test file(s) scanned, expected at least ${MIN_SCANNED_FILES}. The scan roots moved or the cwd is wrong. This is not a clean tree.`
        );
        return 1;
    }
    if (result.violations.length > 0 || result.staleAllowlist.length > 0) {
        for (const v of result.violations) {
            console.error(`  ${v.file}:${v.line} (.${v.kind}) ${v.snippet}`);
        }
        for (const f of result.staleAllowlist) {
            console.error(
                `  ${f}: allowlisted but no longer has a hard skip. Remove it from ALLOWLIST (the list only shrinks).`
            );
        }
        console.error(
            '\nERROR: .only() isolates a suite and a hard .skip() hides one. Remove them before merging; use it.skipIf(condition) for a legitimate conditional skip.'
        );
        return 1;
    }
    console.log(
        `check-no-disabled-tests: OK, ${result.scannedFiles} test file(s) scanned, ${Object.keys(ALLOWLIST).length} allowlisted file(s).`
    );
    return 0;
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
    process.exit(run({ rootDir: process.cwd() }));
}
