/**
 * @file check-permissive-status-asserts.ts
 * @description HOS-2805 (F4, T-4.5). A SHRINK-ONLY ratchet over permissive HTTP status
 * assertions in `apps/api/test/**`. A test that accepts several statuses (or only asserts
 * when the route happened to answer 2xx) passes for the wrong reason: it cannot tell a
 * working route from a request that stopped at a gate (HOS-2805 found most mirror tests
 * answering `400 MISSING_REQUIRED_HEADER` while "passing").
 *
 * ## What is counted, per file
 *
 * 1. `toContain(<expr>.status)`: any argument that ends in `status`, with `.`/`?.`
 *    chains, element access, a parenthesised cast (`(error as { status: number }).status`)
 *    or the bare identifier (`toContain(status)`). `toContain(res.statusText)` and
 *    `toBe(res.status)` are not matched.
 * 2. `if (<expr>.status === 2xx)` (also `==`, and a bare `status`): the assertions
 *    inside silently vanish when the route answers anything else.
 *
 * Whole-line `//` and `*` comments are ignored. Counts are per match, not per line.
 *
 * ## Baseline
 *
 * `scripts/baselines/permissive-status-asserts.json`:
 * `{ "files": { "<repo-relative path>": { "count": N, "reason"?: "..." } } }`, sorted,
 * counts > 0 only. A test that genuinely accepts several outcomes (a race) stays in the
 * baseline with a `reason` naming why; `--update` preserves reasons.
 *
 * ## Verdicts (exit 1 on any of them, matching `check-no-disabled-tests`)
 *
 * - a file's count ROSE, or a file absent from the baseline has a count > 0;
 * - a file's count FELL: shrink the baseline in the same PR (`--update`), so the freed
 *   slack can never be spent on a new permissive assertion;
 * - a baseline entry names a file that no longer exists (or no longer has a match).
 *
 * ## CLI
 *
 * - (no flag) check.
 * - `--update` rewrites the baseline from the tree, preserving reasons. It refuses to
 *   record a rise or a new file, because a ratchet that regenerates upward is no ratchet.
 *   The first run, with no baseline file yet, may create it.
 *
 * ## What it cannot see
 *
 * - Other permissive forms: `toBeOneOf`, `expect(a === 200 || a === 404).toBe(true)`,
 *   `[200, 404].includes(res.status)`, a status read into a differently named variable
 *   and compared later, a multi-line `toContain(\n res.status\n)`.
 * - Tests outside `apps/api/test/**` and non-TypeScript files.
 * - Whether a counted assertion is justified: that is the `reason` field's job.
 *
 * Exit codes: 0 = clean; 1 = a violation or an untrustworthy scan.
 */

import type { Dirent } from 'node:fs';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

/** Root scanned, relative to the repo root. */
export const SCAN_ROOT = 'apps/api/test';

/** Baseline path, relative to the repo root. */
export const BASELINE_PATH = 'scripts/baselines/permissive-status-asserts.json';

/** Fewer files than this means the scan root moved: not a clean tree (api tests: ~1900). */
export const MIN_SCANNED_FILES = 500;

const SKIPPED_DIRS = new Set(['node_modules', 'dist', '.turbo']);
const SCANNED_FILE = /\.tsx?$/;

/**
 * `toContain(<expr>.status)`. The argument is a chain of identifier characters, `.`, `?`,
 * `[]` and balanced one-level parentheses (a cast), ending in `status` right before the
 * closing paren, so `statusText` and `statusCode` do not match.
 */
export const TO_CONTAIN_STATUS = /\.toContain\(\s*(?:[\w$.?[\]]|\([^()]*\))*?\bstatus\s*\)/g;

/**
 * `if (<expr>.status === 2xx ...)`, also `==` and a bare `status`. The status literal must
 * not continue into a longer number, so `if (res.status === 2000)` is not matched.
 */
export const IF_STATUS_2XX = /\bif\s*\(\s*(?:[\w$]+\??\.)*status\s*===?\s*2\d\d(?!\d)/g;

/** One baseline entry. */
export interface BaselineEntry {
    readonly count: number;
    /** Why the file genuinely accepts several outcomes. Never needed for a count of a fixable assertion. */
    readonly reason?: string;
}

/** The baseline file. */
export interface Baseline {
    readonly files: Readonly<Record<string, BaselineEntry>>;
}

/** Verdict of comparing the observed counts with the baseline. */
export interface Comparison {
    /** Count rose, or a file absent from the baseline has a count. */
    readonly rose: readonly { file: string; baseline: number; actual: number }[];
    /** Count fell: the baseline must shrink. */
    readonly fell: readonly { file: string; baseline: number; actual: number }[];
    /** Baseline entries whose file does not exist any more (actual is 0). */
    readonly missing: readonly { file: string; baseline: number }[];
}

/**
 * Counts permissive status assertions in one source text.
 *
 * @param input.source - File contents
 * @returns The number of matches of both patterns, whole-line comments excluded
 */
export function countPermissiveAsserts({ source }: { readonly source: string }): number {
    let total = 0;
    for (const raw of source.split('\n')) {
        const text = raw.trim();
        if (text.startsWith('//') || text.startsWith('*') || text.startsWith('/*')) continue;
        total += (text.match(TO_CONTAIN_STATUS) ?? []).length;
        total += (text.match(IF_STATUS_2XX) ?? []).length;
    }
    return total;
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
        if (entry.isDirectory()) {
            if (!SKIPPED_DIRS.has(entry.name)) walk({ dir: full, rootDir, files });
        } else if (SCANNED_FILE.test(entry.name)) {
            files.push(relative(rootDir, full).split('\\').join('/'));
        }
    }
}

/** Result of scanning the tree. */
export interface ScanResult {
    readonly scannedFiles: number;
    /** Repo-relative path to count, only counts > 0, sorted by path. */
    readonly counts: Readonly<Record<string, number>>;
}

/**
 * Scans `apps/api/test/**` for permissive status assertions.
 *
 * @param input.rootDir - Repo root
 */
export function scanTree({ rootDir }: { readonly rootDir: string }): ScanResult {
    const files: string[] = [];
    walk({ dir: join(rootDir, SCAN_ROOT), rootDir, files });
    files.sort();
    const counts: Record<string, number> = {};
    for (const file of files) {
        const count = countPermissiveAsserts({ source: readFileSync(join(rootDir, file), 'utf8') });
        if (count > 0) counts[file] = count;
    }
    return { scannedFiles: files.length, counts };
}

/**
 * Compares observed counts with the baseline.
 *
 * @param input.counts - Observed counts (counts > 0 only)
 * @param input.baseline - The committed baseline
 */
export function compareToBaseline({
    counts,
    baseline
}: {
    readonly counts: Readonly<Record<string, number>>;
    readonly baseline: Baseline;
}): Comparison {
    const rose: { file: string; baseline: number; actual: number }[] = [];
    const fell: { file: string; baseline: number; actual: number }[] = [];
    const missing: { file: string; baseline: number }[] = [];
    for (const [file, actual] of Object.entries(counts)) {
        const allowed = Object.hasOwn(baseline.files, file) ? baseline.files[file].count : 0;
        if (actual > allowed) rose.push({ file, baseline: allowed, actual });
    }
    for (const [file, entry] of Object.entries(baseline.files)) {
        const actual = Object.hasOwn(counts, file) ? counts[file] : 0;
        if (actual === 0) {
            missing.push({ file, baseline: entry.count });
        } else if (actual < entry.count) {
            fell.push({ file, baseline: entry.count, actual });
        }
    }
    return { rose, fell, missing };
}

/**
 * Builds the next baseline from observed counts, keeping the `reason` of files that stay.
 *
 * @param input.counts - Observed counts
 * @param input.previous - The current baseline, if any
 */
export function buildBaseline({
    counts,
    previous
}: {
    readonly counts: Readonly<Record<string, number>>;
    readonly previous: Baseline | null;
}): Baseline {
    const files: Record<string, BaselineEntry> = {};
    for (const file of Object.keys(counts).sort()) {
        const reason =
            previous && Object.hasOwn(previous.files, file)
                ? previous.files[file].reason
                : undefined;
        files[file] = reason ? { count: counts[file], reason } : { count: counts[file] };
    }
    return { files };
}

/** Reads the baseline, or `null` when the file does not exist. */
function readBaseline({ rootDir }: { readonly rootDir: string }): Baseline | null {
    const path = join(rootDir, BASELINE_PATH);
    if (!existsSync(path)) return null;
    return JSON.parse(readFileSync(path, 'utf8')) as Baseline;
}

/**
 * CLI entry.
 *
 * @param input.rootDir - Repo root
 * @param input.argv - Flags (`--update`)
 * @returns The process exit code
 */
export function run({
    rootDir,
    argv = []
}: {
    readonly rootDir: string;
    readonly argv?: readonly string[];
}): number {
    const scan = scanTree({ rootDir });
    if (scan.scannedFiles < MIN_SCANNED_FILES) {
        console.error(
            `check-permissive-status-asserts: only ${scan.scannedFiles} file(s) scanned under ${SCAN_ROOT}, expected at least ${MIN_SCANNED_FILES}. The scan root moved or the cwd is wrong. This is not a clean tree.`
        );
        return 1;
    }
    const baseline = readBaseline({ rootDir });
    const total = Object.values(scan.counts).reduce((a, b) => a + b, 0);

    if (argv.includes('--update')) {
        if (baseline) {
            const { rose } = compareToBaseline({ counts: scan.counts, baseline });
            if (rose.length > 0) {
                for (const r of rose) {
                    console.error(`  ${r.file}: ${r.baseline} -> ${r.actual}`);
                }
                console.error(
                    '\nERROR: --update only shrinks the baseline. Fix the assertions above; a test that genuinely accepts several outcomes is added to the baseline BY HAND with a "reason".'
                );
                return 1;
            }
        }
        const next = buildBaseline({ counts: scan.counts, previous: baseline });
        writeFileSync(join(rootDir, BASELINE_PATH), `${JSON.stringify(next, null, 4)}\n`);
        console.log(
            `check-permissive-status-asserts: baseline written, ${Object.keys(next.files).length} file(s), ${total} assertion(s).`
        );
        return 0;
    }

    if (!baseline) {
        console.error(
            `check-permissive-status-asserts: ${BASELINE_PATH} is missing. Create it with: pnpm check:permissive-status-asserts --update`
        );
        return 1;
    }

    const { rose, fell, missing } = compareToBaseline({ counts: scan.counts, baseline });
    if (rose.length > 0 || fell.length > 0 || missing.length > 0) {
        for (const r of rose) {
            console.error(
                `  ${r.file}: ${r.actual} permissive status assertion(s), baseline allows ${r.baseline}. Assert the exact status the route returns.`
            );
        }
        for (const f of fell) {
            console.error(
                `  ${f.file}: improved, ${f.baseline} -> ${f.actual}. Shrink the baseline in this PR.`
            );
        }
        for (const m of missing) {
            console.error(
                `  ${m.file}: baseline lists ${m.baseline} but the file is gone or has none left. Remove the entry.`
            );
        }
        console.error(
            `\nERROR: permissive status assertions (toContain(res.status), if (res.status === 2xx)) may only decrease. Fix the test, then run: pnpm check:permissive-status-asserts --update`
        );
        return 1;
    }
    console.log(
        `check-permissive-status-asserts: OK, ${scan.scannedFiles} file(s) scanned, ${Object.keys(scan.counts).length} file(s) / ${total} assertion(s) in the baseline.`
    );
    return 0;
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
    process.exit(run({ rootDir: process.cwd(), argv: process.argv.slice(2) }));
}
