/**
 * @file check-user-event-delay.ts
 * @description HOS-2809 (F8, T-8.5). A SHRINK-ONLY ratchet over `userEvent.setup(` calls
 * that do not set `delay`. `@testing-library/user-event` waits a real `setTimeout` between
 * every interaction by default (`delay: 0`, a macrotask per keystroke or click), which
 * dominates the wall time of component tests that type into forms. `delay: null` skips the
 * wait. The codemod moved the tree to `userEvent.setup({ delay: null })`; this guard keeps
 * it there.
 *
 * ## What is counted, per file
 *
 * Test files under `apps/` and `packages/`: `*.test.ts`, `*.test.tsx`, and any `.ts`/`.tsx`
 * under a `test/` or `__tests__/` directory (helpers). `//` and block comments are blanked
 * first (the tokenizer is shared with `check-permissive-status-asserts`).
 *
 * Every `userEvent.setup(` is one call. Its argument list is read up to the matching
 * parenthesis, so a multi-line options object is handled. A call counts when the argument
 * list holds no `delay` word:
 *
 * - `userEvent.setup()` counts.
 * - `userEvent.setup({ advanceTimers: vi.advanceTimersByTime })` counts.
 * - `userEvent.setup({ delay: null })` and `userEvent.setup({ advanceTimers, delay: null })`
 *   do not (any `delay` option is a deliberate choice, including a number).
 *
 * ## Baseline
 *
 * `scripts/baselines/user-event-delay.json`:
 * `{ "files": { "<repo-relative path>": { "count": N, "reason"?: "..." } } }`, sorted,
 * counts > 0 only. A file that cannot run with `delay: null` stays in the baseline with a
 * `reason` naming why; `--update` preserves reasons.
 *
 * ## Verdicts (exit 1 on any of them)
 *
 * - a file's count ROSE, or a file absent from the baseline has a count > 0;
 * - a file's count FELL: shrink the baseline in the same PR (`--update`), so the freed
 *   slack can never be spent on a new call without `delay`;
 * - a baseline entry names a file that no longer exists (or no longer has a match).
 *
 * ## CLI
 *
 * - (no flag) check.
 * - `--update` rewrites the baseline from the tree, preserving reasons. It refuses to
 *   record a rise or a new file. The first run, with no baseline file yet, may create it.
 *
 * ## What it cannot see
 *
 * - A call whose options come from a variable (`userEvent.setup(options)`): it counts as
 *   missing `delay` because the argument holds no `delay` word, even if the variable has it.
 * - A `delay` word that is not the option (`{ x: delay }` reads as set). `delayTimers` does
 *   not match: the word must stand alone.
 * - A renamed import (`import ue from '@testing-library/user-event'`) or a direct
 *   `userEvent.type(...)` call, which also uses the default delay.
 * - Comment stripping is the small tokenizer of `check-permissive-status-asserts`: it does
 *   not follow regex literals or `${...}` nested in a template.
 * - Tests outside `apps/` and `packages/`, and non-TypeScript files.
 *
 * Exit codes: 0 = clean; 1 = a violation or an untrustworthy scan.
 */

import type { Dirent } from 'node:fs';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { stripComments } from './check-permissive-status-asserts.js';

/** Roots scanned, relative to the repo root. */
export const SCAN_ROOTS = ['apps', 'packages'] as const;

/** Baseline path, relative to the repo root. */
export const BASELINE_PATH = 'scripts/baselines/user-event-delay.json';

/** Fewer test files than this means the scan roots moved: not a clean tree (~7400 today). */
export const MIN_SCANNED_FILES = 2000;

/** Directory names never walked. Exported for the pre-commit runner (HOS-2808). */
export const SKIPPED_DIRS = new Set([
    'node_modules',
    'dist',
    '.turbo',
    '.astro',
    '.output',
    'coverage'
]);
const TEST_FILE = /\.test\.tsx?$/;
const TS_FILE = /\.tsx?$/;
const HELPER_DIR = /(?:^|\/)(?:test|__tests__)\//;

/** The head of a call: `userEvent.setup(`, stopping right after the opening parenthesis. */
export const SETUP_CALL = /\buserEvent\s*\.\s*setup\s*\(/g;

/** A `delay` option anywhere in the argument list. */
const DELAY_OPTION = /\bdelay\b/;

/**
 * Counts `userEvent.setup(` calls without a `delay` option in one source text.
 *
 * @param input.source - File contents
 * @returns The number of calls missing `delay`, comments excluded
 */
export function countMissingDelay({ source }: { readonly source: string }): number {
    const text = stripComments({ source });
    let total = 0;
    for (const match of text.matchAll(SETUP_CALL)) {
        const start = match.index + match[0].length;
        let depth = 1;
        let i = start;
        while (i < text.length && depth > 0) {
            if (text[i] === '(') depth += 1;
            else if (text[i] === ')') depth -= 1;
            i += 1;
        }
        const args = text.slice(start, depth === 0 ? i - 1 : i);
        if (!DELAY_OPTION.test(args)) total += 1;
    }
    return total;
}

/** One baseline entry. */
export interface BaselineEntry {
    readonly count: number;
    /** Why the file cannot run with `delay: null`. */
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
 * True for a scanned path: a `*.test.ts(x)` file, or a `.ts(x)` helper under a `test/`
 * or `__tests__/` directory. Exported for the pre-commit runner (HOS-2808).
 */
export function isScannedFile({ path }: { readonly path: string }): boolean {
    return TEST_FILE.test(path) || (TS_FILE.test(path) && HELPER_DIR.test(path));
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
        } else {
            const rel = relative(rootDir, full).split('\\').join('/');
            if (isScannedFile({ path: rel })) files.push(rel);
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
 * Scans the test files under `apps/` and `packages/` for `userEvent.setup(` without `delay`.
 *
 * @param input.rootDir - Repo root
 */
export function scanTree({ rootDir }: { readonly rootDir: string }): ScanResult {
    const files: string[] = [];
    for (const root of SCAN_ROOTS) walk({ dir: join(rootDir, root), rootDir, files });
    files.sort();
    const counts: Record<string, number> = {};
    for (const file of files) {
        const count = countMissingDelay({ source: readFileSync(join(rootDir, file), 'utf8') });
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
            `check-user-event-delay: only ${scan.scannedFiles} test file(s) scanned under ${SCAN_ROOTS.join(', ')}, expected at least ${MIN_SCANNED_FILES}. The scan roots moved or the cwd is wrong. This is not a clean tree.`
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
                    '\nERROR: --update only shrinks the baseline. Add `delay: null` to the calls above; a file that cannot run without the delay is added to the baseline BY HAND with a "reason".'
                );
                return 1;
            }
        }
        const next = buildBaseline({ counts: scan.counts, previous: baseline });
        writeFileSync(join(rootDir, BASELINE_PATH), `${JSON.stringify(next, null, 4)}\n`);
        console.log(
            `check-user-event-delay: baseline written, ${Object.keys(next.files).length} file(s), ${total} call(s).`
        );
        return 0;
    }

    if (!baseline) {
        console.error(
            `check-user-event-delay: ${BASELINE_PATH} is missing. Create it with: pnpm check:user-event-delay --update`
        );
        return 1;
    }

    const { rose, fell, missing } = compareToBaseline({ counts: scan.counts, baseline });
    if (rose.length > 0 || fell.length > 0 || missing.length > 0) {
        for (const r of rose) {
            console.error(
                `  ${r.file}: ${r.actual} userEvent.setup() call(s) without delay, baseline allows ${r.baseline}. Use userEvent.setup({ delay: null }).`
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
            `\nERROR: userEvent.setup() without a delay option may only decrease (each call waits a real timer per interaction). Use userEvent.setup({ delay: null }), then run: pnpm check:user-event-delay --update`
        );
        return 1;
    }
    console.log(
        `check-user-event-delay: OK, ${scan.scannedFiles} test file(s) scanned, ${Object.keys(scan.counts).length} file(s) / ${total} call(s) in the baseline.`
    );
    return 0;
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
    process.exit(run({ rootDir: process.cwd(), argv: process.argv.slice(2) }));
}
