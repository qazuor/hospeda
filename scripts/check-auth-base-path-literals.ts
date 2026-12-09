/**
 * @file check-auth-base-path-literals.ts
 * @description GUARD:HOS-2766 (AC-17): `apps/api/src` never spells a Better Auth
 * base path by hand. The web instance lives at `/api/auth` and the admin one at
 * `/api/admin-auth`; both come from `@repo/config` (`WEB_AUTH_BASE_PATH`,
 * `ADMIN_AUTH_BASE_PATH`).
 *
 * ## Why
 *
 * The two instances share one API. A hand-written `'/api/auth/...'` in a
 * middleware silently covers the web instance and forgets the admin one (rate
 * limit tier, cache bypass, sandbox allowlist, validation exemptions), and the
 * hole only shows when somebody signs in to the admin. Building every such
 * path from the constants makes the admin entry a visible, reviewed addition.
 *
 * ## What it checks
 *
 * Every non-test `.ts` file under `apps/api/src`, line by line. A line whose
 * first non-blank characters are a comment marker (`//`, `/*`, `*`) is skipped,
 * and so is a trailing `//` comment. It fails when a quoted string (single,
 * double or template) contains `/api/auth` or `/api/admin-auth`.
 * `packages/config/src/auth-surface.ts`, where the paths are defined, is
 * outside the scanned tree. A scan of fewer than {@link MIN_SCANNED_FILES}
 * files fails closed: the root moved, this is not a clean tree.
 *
 * ## What it cannot see (blind spots)
 *
 * - Concatenation: `'/api/' + 'auth'`, or `['/api', 'auth'].join('/')`.
 * - A path assembled from another variable (`const base = '/api'; base + '/auth'`).
 * - Block comments whose lines do not start with `*` (the scanner is
 *   line-based, not a parser): a literal inside such a line is still flagged,
 *   and a comment continuation that starts with code characters may be.
 * - A multi-line template literal: only the line that opens it is inspected
 *   for quotes, so a path on a continuation line is missed.
 * - Regular expression literals such as `/\/api\/auth/`.
 * - A regular expression literal earlier on the same line that contains `//` or
 *   a quote character: the scanner reads the `//` as a trailing comment, or
 *   the quote as the start of a string, and a real literal later on that line
 *   is hidden.
 * - Everything outside `apps/api/src`: the admin app, the web app, e2e,
 *   docs and the `scripts/` directory.
 *
 * Exit codes: 0 = clean; 1 = a violation or an untrustworthy scan.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

/** Directory scanned, relative to the repo root. */
export const SCAN_ROOT = 'apps/api/src';

/** Fewer files than this means the scan root moved: not a clean tree. */
export const MIN_SCANNED_FILES = 1000;

/** The two base paths that must come from `@repo/config`, never from a literal. */
const FORBIDDEN_PATHS = ['/api/auth', '/api/admin-auth'] as const;

const SKIPPED_DIRS = new Set(['dist', ['node', 'modules'].join('_')]);
const TEST_FILE = /\.(?:test|spec)\.ts$/;

/** One forbidden literal. */
export interface AuthBasePathViolation {
    readonly file: string;
    readonly line: number;
    readonly snippet: string;
}

/** A line that only continues or opens a comment. */
function isCommentLine({ line }: { readonly line: string }): boolean {
    const trimmed = line.trimStart();
    return trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*');
}

/** The values of the quoted strings on one line, ignoring a trailing `//` comment. */
function quotedValues({ line }: { readonly line: string }): readonly string[] {
    const values: string[] = [];
    let quote: string | null = null;
    let value = '';
    for (let index = 0; index < line.length; index += 1) {
        const char = line[index] as string;
        if (quote !== null) {
            if (char === '\\' && index + 1 < line.length) {
                value += line[index + 1];
                index += 1;
            } else if (char === quote) {
                values.push(value);
                quote = null;
            } else {
                value += char;
            }
            continue;
        }
        if (char === '/' && line[index + 1] === '/') break;
        if (char === '"' || char === "'" || char === '`') {
            quote = char;
            value = '';
        }
    }
    // A template literal that continues on the next line: inspect what we have.
    if (quote !== null) values.push(value);
    return values;
}

/**
 * Finds hand-written Better Auth base paths in one file's source.
 *
 * @param input.file - Path used in the report.
 * @param input.source - File contents.
 * @returns Every offending line, outside comments.
 */
export function findAuthBasePathLiterals(input: {
    readonly file: string;
    readonly source: string;
}): readonly AuthBasePathViolation[] {
    const found: AuthBasePathViolation[] = [];
    for (const [index, line] of input.source.split('\n').entries()) {
        if (isCommentLine({ line })) continue;
        const hit = quotedValues({ line }).some((value) =>
            FORBIDDEN_PATHS.some((path) => value.includes(path))
        );
        if (hit) found.push({ file: input.file, line: index + 1, snippet: line.trim() });
    }
    return found;
}

function walk({ dir, acc }: { readonly dir: string; readonly acc: string[] }): void {
    for (const name of readdirSync(dir)) {
        if (SKIPPED_DIRS.has(name)) continue;
        const full = join(dir, name);
        if (statSync(full).isDirectory()) walk({ dir: full, acc });
        else if (name.endsWith('.ts') && !TEST_FILE.test(name)) acc.push(full);
    }
}

/**
 * Scans `apps/api/src`.
 *
 * @param input.root - Repo root (defaults to the repo this script lives in).
 * @returns The violations and how many files were scanned.
 */
export function scanRepo(input: { readonly root?: string } = {}): {
    readonly violations: readonly AuthBasePathViolation[];
    readonly scannedFiles: number;
} {
    const root = input.root ?? resolve(import.meta.dirname, '..');
    const files: string[] = [];
    try {
        walk({ dir: join(root, SCAN_ROOT), acc: files });
    } catch {
        // A missing root shows up as a low scannedFiles count.
    }
    const violations: AuthBasePathViolation[] = [];
    for (const abs of files) {
        violations.push(
            ...findAuthBasePathLiterals({
                file: relative(root, abs),
                source: readFileSync(abs, 'utf8')
            })
        );
    }
    return { violations, scannedFiles: files.length };
}

/**
 * Runs the guard.
 *
 * @param input.root - Repo root (defaults to the repo this script lives in).
 * @param input.minScannedFiles - Floor below which the scan is not trusted.
 * @returns The exit code and the text to print.
 */
export function run(input: { readonly root?: string; readonly minScannedFiles?: number } = {}): {
    readonly exitCode: 0 | 1;
    readonly output: string;
} {
    const floor = input.minScannedFiles ?? MIN_SCANNED_FILES;
    const result = scanRepo({ root: input.root });
    if (result.scannedFiles < floor) {
        return {
            exitCode: 1,
            output:
                `check-auth-base-path-literals: only ${result.scannedFiles} file(s) scanned under ` +
                `${SCAN_ROOT}, expected at least ${floor}. The scan root moved or the cwd is ` +
                'wrong. This is not a clean tree.'
        };
    }
    if (result.violations.length > 0) {
        const lines = ['=== GUARD:HOS-2766 hand-written Better Auth base path ===', ''];
        for (const v of result.violations) lines.push(`  ${v.file}:${v.line}\n      ${v.snippet}`);
        lines.push(
            '',
            'Build the path from @repo/config instead: WEB_AUTH_BASE_PATH (/api/auth) or',
            'ADMIN_AUTH_BASE_PATH (/api/admin-auth). A literal covers one instance and forgets the other.'
        );
        return { exitCode: 1, output: lines.join('\n') };
    }
    return {
        exitCode: 0,
        output: `check-auth-base-path-literals: OK, ${result.scannedFiles} file(s) scanned, no hand-written Better Auth base path.`
    };
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
    const { exitCode, output } = run();
    (exitCode === 0 ? console.log : console.error)(output);
    process.exit(exitCode);
}
