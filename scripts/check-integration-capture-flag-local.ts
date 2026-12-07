/**
 * @file check-integration-capture-flag-local.ts
 * @description HOS-2780: `app.integration_capture` is only ever set for ONE
 * transaction.
 *
 * `integration_capture()` skips capture while `app.integration_capture = 'off'`.
 * Set at session level, the flag survives the transaction and rides the pooled
 * connection into every later request, which then silently captures nothing. So the
 * flag may be set only with `SET LOCAL app.integration_capture ...` or
 * `set_config('app.integration_capture', ..., true)`.
 *
 * ## The predicate (what a red proves, and nothing more)
 *
 * Any file git sees with a code (`.ts .tsx .mts .cts .js .jsx .mjs .cjs`) or `.sql`
 * extension, tests included (a test connection is pooled too), with its comments
 * blanked out, fails when it spells:
 * - `SET app.integration_capture`, `SET SESSION app.integration_capture`, or an
 *   `ALTER ROLE|DATABASE ... SET app.integration_capture` (any `SET` not followed by
 *   `LOCAL`);
 * - or `set_config('app.integration_capture', <value>, <x>)` where `<x>` is not the
 *   literal `true`.
 *
 * NOT seen, on purpose: a setting name built at runtime, and a third argument held
 * in a variable (it is red: only the literal `true` passes).
 *
 * ## Fails loud
 *
 * A tree without the capture trigger extra is a moved file or a wrong cwd.
 *
 * ## Positive control
 *
 * `scripts/__tests__/check-integration-capture-flag-local.test.ts` breaks it on
 * purpose over throwaway git trees.
 *
 * Exit codes: 0 = clean; 1 = a session-level set, or a check that cannot be enforced.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { withoutComments } from './check-billing-verticals-boundary.js';

const CODE_FILE = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
const SQL_FILE = /\.sql$/;

/** The extra that reads the flag; its absence means the check cannot be enforced. */
export const CAPTURE_TRIGGER_FILE =
    'packages/db/src/migrations/extras/061-hos2780-integration-capture.trigger.sql';

/** This guard and its test spell the forbidden forms on purpose. */
const SELF = new Set([
    'scripts/check-integration-capture-flag-local.ts',
    'scripts/__tests__/check-integration-capture-flag-local.test.ts'
]);

const SESSION_SET = /\bSET\s+(?!LOCAL\b)(?:SESSION\s+)?app\.integration_capture\b/gi;
const SET_CONFIG =
    /\bset_config\s*\(\s*['"]app\.integration_capture['"]\s*,\s*(?:'[^']*'|"[^"]*"|[^,)]+)\s*,\s*([^)]*?)\s*\)/gi;

/** One session-level set of the flag. */
export interface SessionLevelSet {
    readonly file: string;
    readonly line: number;
}

/** Blanks `--` comments of SQL, keeping line breaks. */
function withoutSqlComments(source: string): string {
    return source.replace(/--[^\n]*/g, (comment) => ' '.repeat(comment.length));
}

/**
 * The session-level sets of `app.integration_capture` in one file's source.
 *
 * @returns Every offending spelling with its line, empty when the file is clean
 */
export function findSessionLevelSets(args: {
    readonly file: string;
    readonly source: string;
}): readonly SessionLevelSet[] {
    const code = SQL_FILE.test(args.file)
        ? withoutSqlComments(args.source)
        : withoutComments(args.source);
    const lineOf = (index: number) => code.slice(0, index).split('\n').length;
    const found: SessionLevelSet[] = [];
    for (const match of code.matchAll(SESSION_SET)) {
        found.push({ file: args.file, line: lineOf(match.index ?? 0) });
    }
    for (const match of code.matchAll(SET_CONFIG)) {
        if ((match[1] ?? '').toLowerCase() !== 'true') {
            found.push({ file: args.file, line: lineOf(match.index ?? 0) });
        }
    }
    return found.sort((a, b) => a.line - b.line);
}

/** The files git sees under `root`. */
function listFiles({ root }: { readonly root: string }): readonly string[] {
    const out = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], {
        cwd: root,
        encoding: 'utf8',
        maxBuffer: 256 * 1024 * 1024
    });
    return out
        .split('\0')
        .filter((file) => file !== '' && !/(^|\/)(node_modules|dist)\//.test(file));
}

/**
 * Runs the check and renders its report.
 *
 * @param args.root - Repo root (defaults to the cwd)
 * @returns The exit code and the report text
 */
export function run(args: { readonly root?: string } = {}): {
    readonly exitCode: 0 | 1;
    readonly output: string;
} {
    const root = resolve(args.root ?? process.cwd());
    const lines = ['=== HOS-2780 — app.integration_capture is set per transaction only ==='];
    const all = listFiles({ root });
    if (!all.includes(CAPTURE_TRIGGER_FILE)) {
        lines.push(
            `ERROR: ${CAPTURE_TRIGGER_FILE} not found in ${root}. Fix the guard or the cwd; a moved trigger is not a clean tree.`
        );
        return { exitCode: 1, output: lines.join('\n') };
    }
    const files = all.filter(
        (file) => (CODE_FILE.test(file) || SQL_FILE.test(file)) && !SELF.has(file)
    );
    const sets = files.flatMap((file) =>
        findSessionLevelSets({ file, source: readFileSync(join(root, file), 'utf8') })
    );
    if (sets.length > 0) {
        lines.push(
            `FAIL: ${sets.length} session-level set(s) of app.integration_capture. Use SET LOCAL or ` +
                "set_config('app.integration_capture', value, true): a session-level 'off' rides the pooled " +
                'connection and silently stops capture for every later request.'
        );
        for (const s of sets) lines.push(`  ${s.file}:${s.line}`);
        return { exitCode: 1, output: lines.join('\n') };
    }
    lines.push(
        `OK: ${files.length} code and SQL file(s) scanned; app.integration_capture is only set per transaction.`
    );
    return { exitCode: 0, output: lines.join('\n') };
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
    const { exitCode, output } = run();
    (exitCode === 0 ? console.log : console.error)(output);
    process.exit(exitCode);
}
