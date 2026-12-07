/**
 * @file check-vitest-worker-cap.ts
 * @description GUARD (HOS-2801 / HOS-2799 T-0.3): every vitest config sets its
 * worker count through `resolveTestWorkers` from `vitest.shared.config.ts`, so
 * the local safety cap and the `HOSPEDA_TEST_MAX_WORKERS` override can reach it.
 * (An override only applies where the variable reaches the config process; under
 * turbo that is `turbo.json` `globalPassThroughEnv`.)
 *
 * ## Scope
 *
 * Tracked `vitest*.config*` files (`.ts .mts .cts .js .mjs .cjs`) under `apps/`,
 * `packages/`, `scripts/` and `infra/`.
 *
 * ## Predicates
 *
 * (a) Every `maxWorkers` token must be exactly
 *     `maxWorkers: resolveTestWorkers(...).workers`. A numeric literal, a string,
 *     an identifier, arithmetic, a shorthand property or a quoted key all fail.
 * (b) A config must either contain that helper call or declare
 *     `fileParallelism: false` as a literal property. Serial configs run one
 *     file at a time and are exempt.
 *
 * ## What it cannot see
 *
 * - Comments are stripped with a small scanner that understands quotes and
 *   template literals but not regex literals, so a `/` regex containing a quote
 *   or `//` can confuse it.
 * - `fileParallelism: false` is matched as text, not as a property of the `test`
 *   block: the same text in another object would also satisfy it.
 * - A config that never mentions `maxWorkers` but is handed one by `mergeConfig`
 *   from a base that sets it is judged by its own text (it must still use the helper).
 * - Configs outside the four roots, and the root `vitest.config.ts`.
 *
 * Fewer than {@link MIN_CONFIGS} configs found is an untrustworthy scan and fails
 * closed. Raise the floor when configs are added; lowering it needs a reason.
 *
 * Exit codes: 0 = clean; 1 = a violation or an untrustworthy scan.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/** Number of configs found when this guard was written (40 + the infra Worker). */
const MIN_CONFIGS = 41;
const CONFIG_FILE = /(?:^|\/)vitest[^/]*\.config[^/]*\.[cm]?[jt]s$/;
const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]s$/;
const SCAN_ROOTS = ['apps/', 'packages/', 'scripts/', 'infra/'] as const;

/** One predicate failure. */
export interface WorkerCapViolation {
    readonly predicate: 'a' | 'b';
    readonly file: string;
    readonly detail: string;
}

/**
 * Remove block and line comments while keeping string and template literals
 * intact, so a glob such as `'**\/*.ts'` is not read as a comment opener.
 * Regex literals are not understood (see the file header).
 */
function stripComments({ source }: { readonly source: string }): string {
    let out = '';
    let i = 0;
    while (i < source.length) {
        const ch = source[i] as string;
        const next = source[i + 1];
        if (ch === '/' && next === '/') {
            while (i < source.length && source[i] !== '\n') i += 1;
        } else if (ch === '/' && next === '*') {
            const end = source.indexOf('*/', i + 2);
            i = end === -1 ? source.length : end + 2;
        } else if (ch === "'" || ch === '"' || ch === '`') {
            let j = i + 1;
            while (j < source.length && source[j] !== ch) j += source[j] === '\\' ? 2 : 1;
            out += source.slice(i, j + 1);
            i = j + 1;
        } else {
            out += ch;
            i += 1;
        }
    }
    return out;
}

/**
 * Returns the index just after the `)` that closes the `(` at `open`, or -1.
 */
function closingParen({ code, open }: { readonly code: string; readonly open: number }): number {
    let depth = 0;
    for (let i = open; i < code.length; i += 1) {
        if (code[i] === '(') depth += 1;
        else if (code[i] === ')') {
            depth -= 1;
            if (depth === 0) return i + 1;
        }
    }
    return -1;
}

/** Counts `maxWorkers` tokens and how many of them are the exact helper form. */
function inspectMaxWorkers({ code }: { readonly code: string }): {
    readonly tokens: number;
    readonly valid: number;
} {
    const tokens = [...code.matchAll(/\bmaxWorkers\b/g)];
    let valid = 0;
    for (const token of tokens) {
        const rest = code.slice((token.index ?? 0) + token[0].length);
        const head = /^\s*:\s*resolveTestWorkers\s*\(/.exec(rest);
        if (!head) continue;
        const open = (token.index ?? 0) + token[0].length + head[0].length - 1;
        const end = closingParen({ code, open });
        if (end === -1) continue;
        if (/^\s*\.workers\s*(?:[,}]|$)/.test(code.slice(end))) valid += 1;
    }
    return { tokens: tokens.length, valid };
}

/**
 * Checks one config's source against the two predicates.
 *
 * @param input - The config path (for messages) and its source text.
 * @returns The violations found; empty when the config is clean.
 */
export function checkConfigSource({
    file,
    source
}: {
    readonly file: string;
    readonly source: string;
}): readonly WorkerCapViolation[] {
    const code = stripComments({ source });
    const violations: WorkerCapViolation[] = [];
    const { tokens, valid } = inspectMaxWorkers({ code });
    if (tokens > valid) {
        violations.push({
            predicate: 'a',
            file,
            detail: '`maxWorkers` must be exactly `resolveTestWorkers({ ci, local }).workers`'
        });
    }
    const isSerial = /\bfileParallelism\s*:\s*false\s*(?:[,}]|$)/m.test(code);
    if (valid === 0 && !isSerial) {
        violations.push({
            predicate: 'b',
            file,
            detail: 'neither `maxWorkers: resolveTestWorkers(...).workers` nor fileParallelism: false'
        });
    }
    return violations;
}

/** Lists tracked vitest config files under the scan roots. */
function listConfigs({ root }: { readonly root: string }): readonly string[] {
    const output = execFileSync('git', ['ls-files', '-z', '--', ...SCAN_ROOTS], {
        cwd: root,
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024
    });
    return output
        .split('\0')
        .filter((file) => CONFIG_FILE.test(file) && !TEST_FILE.test(file))
        .sort();
}

/**
 * Runs the guard over a tree.
 *
 * @param input - Optional repo root and config-count floor (injectable for tests).
 * @returns The exit code and the report text.
 */
export function run({
    root,
    minConfigs
}: {
    readonly root?: string;
    readonly minConfigs?: number;
} = {}): { readonly exitCode: 0 | 1; readonly output: string } {
    const repoRoot = root ?? resolve(import.meta.dirname, '..');
    const floor = minConfigs ?? MIN_CONFIGS;
    const files = listConfigs({ root: repoRoot });
    const lines = ['=== GUARD: every vitest config caps its workers (HOS-2801) ==='];
    if (files.length < floor) {
        lines.push(`ERROR: only ${files.length} config(s) found; expected at least ${floor}.`);
        return { exitCode: 1, output: lines.join('\n') };
    }
    const violations = files.flatMap((file) =>
        checkConfigSource({ file, source: readFileSync(join(repoRoot, file), 'utf8') })
    );
    if (violations.length > 0) {
        for (const item of violations) {
            lines.push(`FAIL (${item.predicate}) ${item.file}: ${item.detail}`);
        }
        return { exitCode: 1, output: lines.join('\n') };
    }
    lines.push(`OK: ${files.length} vitest config(s) checked.`);
    return { exitCode: 0, output: lines.join('\n') };
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
    const { exitCode, output } = run();
    (exitCode === 0 ? console.log : console.error)(output);
    process.exit(exitCode);
}
