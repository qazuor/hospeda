/**
 * @file check-no-disabled-tests.ts
 * @description HOS-2801 (F0, T-0.7). Fails CI when a unit test file isolates or
 * disables tests: `.only(` anywhere, or a hard `.skip(` (`describe.skip`,
 * `it.skip`, `test.skip`, ...). Conditional skips (`it.skipIf(...)`) are fine
 * and are not matched, because `.skip(` needs the paren right after `skip`.
 *
 * One conditional form is rejected, in integration directories only (a path with an
 * `integration` segment): `skipIf(!isXAvailable())`. It turns a missing database into a
 * green run with every test skipped. A suite there must throw instead (HOS-2804, T-3.6).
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
 * Only the Playwright tree `apps/e2e/tests/` is excluded: its `test.skip` /
 * `test.fixme` patterns are owned by `check-no-unconditional-fixme`. The vitest
 * unit tests in `apps/e2e/test/unit/` are scanned like any other package.
 *
 * ## Allowlist
 *
 * `ALLOWLIST` is FROZEN and SHRINK-ONLY, by file AND by count. It names the
 * `.tsx` files whose hard skips predate this guard and records how many skip
 * lines each holds. More than recorded fails (a new skip in an allowlisted file
 * is not tolerated); fewer fails too, asking to lower or remove the entry, so
 * the list can only get shorter. Adding an entry is a reviewed edit to this file
 * and should never happen: fix or delete the test instead. All current entries
 * are resolved by HOS-2804 (F3, T-3.2).
 */

import type { Dirent } from 'node:fs';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

/** Roots scanned, relative to the repo root. */
export const SCAN_ROOTS = ['apps', 'packages', 'scripts/__tests__'] as const;

/** Directory prefixes (repo-relative, `/`-separated) that are never scanned. */
export const EXCLUDED_PREFIXES = ['apps/e2e/tests'] as const;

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

/** One allowlisted file: how many hard-skip lines it may hold, and why. */
export interface AllowlistEntry {
    readonly skips: number;
    readonly reason: string;
}

/**
 * Frozen, shrink-only list of files allowed to keep hard skips, with the exact
 * number of skip lines each holds today.
 */
export const ALLOWLIST: Readonly<Record<string, AllowlistEntry>> = {
    'apps/admin/test/smoke/accommodations.smoke.test.tsx': {
        skips: 1,
        reason: 'one it.skip on the gallery page smoke; resolved by HOS-2804 (F3, T-3.2)'
    },
    'apps/web/test/components/shared/cards/ReviewCard.react.test.tsx': {
        skips: 1,
        reason: 'describe.skip of the Badge migration suite; resolved by HOS-2804 (F3, T-3.2)'
    },
    'packages/feedback/test/components/FeedbackFAB.test.tsx': {
        skips: 2,
        reason: 'two describe.skip FeedbackFAB suites; resolved by HOS-2804 (F3, T-3.2)'
    },
    'packages/feedback/test/e2e/fab-minimize.test.tsx': {
        skips: 3,
        reason: 'three describe.skip localStorage suites; resolved by HOS-2804 (F3, T-3.2)'
    }
};

/** One offending line. */
export interface Violation {
    readonly file: string;
    readonly line: number;
    readonly kind: 'only' | 'skip' | 'db-skip';
    readonly snippet: string;
}

const ONLY = /\.only\s*\(/;
const SKIP = /\.skip\s*\(/;

/**
 * `skipIf(!isFooAvailable())`: a silent skip when the database is missing. In an
 * integration directory the suite must fail loud instead (HOS-2804, T-3.6).
 */
const DB_SKIP = /\.skipIf\(\s*!\s*\w*Available\s*\(/;

/** True for a repo-relative path with an `integration` directory segment. */
function isIntegrationPath(file: string): boolean {
    return file.split('/').slice(0, -1).includes('integration');
}

/**
 * Finds `.only(` and hard `.skip(` in one file. Comments are ignored: whole-line
 * `//` and every block-comment span, which may sit on the same line as code.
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
    const integration = isIntegrationPath(file);
    let inBlock = false;
    source.split('\n').forEach((raw, index) => {
        // Blank the comment spans but keep any code around them, so a call
        // after a same-line block comment is still seen.
        let code = '';
        let rest = raw;
        while (rest.length > 0) {
            if (inBlock) {
                const close = rest.indexOf('*/');
                if (close < 0) {
                    rest = '';
                } else {
                    inBlock = false;
                    rest = rest.slice(close + 2);
                    code += ' ';
                }
            } else {
                const open = rest.indexOf('/*');
                if (open < 0) {
                    code += rest;
                    rest = '';
                } else {
                    code += rest.slice(0, open);
                    inBlock = true;
                    rest = rest.slice(open + 2);
                }
            }
        }
        const text = code.trim();
        if (text.startsWith('//')) return;
        const kind = ONLY.test(text)
            ? 'only'
            : SKIP.test(text)
              ? 'skip'
              : integration && DB_SKIP.test(text)
                ? 'db-skip'
                : null;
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
    let entries: Dirent[];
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
    /** Allowlisted files holding fewer skips than recorded: lower or remove the entry. */
    readonly shrinkable: readonly {
        readonly file: string;
        readonly allowed: number;
        readonly actual: number;
    }[];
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
    readonly allowlist?: Readonly<Record<string, AllowlistEntry>>;
}): ScanResult {
    const files: string[] = [];
    for (const root of SCAN_ROOTS) walk({ dir: join(rootDir, root), rootDir, files });

    const violations: Violation[] = [];
    const shrinkable: { file: string; allowed: number; actual: number }[] = [];
    const skipsByFile = new Map<string, number>();
    for (const file of files) {
        const found = findDisabledTests({
            file,
            source: readFileSync(join(rootDir, file), 'utf8')
        });
        const entry = Object.hasOwn(allowlist, file) ? allowlist[file] : undefined;
        let seen = 0;
        for (const v of found) {
            if (v.kind === 'skip' && entry) {
                seen += 1;
                // Only the lines beyond the recorded count are violations.
                if (seen > entry.skips) violations.push(v);
                continue;
            }
            violations.push(v);
        }
        if (entry) skipsByFile.set(file, seen);
    }
    for (const [file, entry] of Object.entries(allowlist)) {
        const actual = skipsByFile.get(file) ?? 0;
        if (actual < entry.skips) shrinkable.push({ file, allowed: entry.skips, actual });
    }
    return { scannedFiles: files.length, violations, shrinkable };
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
    if (result.violations.length > 0 || result.shrinkable.length > 0) {
        for (const v of result.violations) {
            console.error(`  ${v.file}:${v.line} (.${v.kind}) ${v.snippet}`);
        }
        for (const s of result.shrinkable) {
            console.error(
                `  ${s.file}: allowlisted for ${s.allowed} hard skip(s) but holds ${s.actual}. Lower its count or remove the entry from ALLOWLIST (the list only shrinks).`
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
