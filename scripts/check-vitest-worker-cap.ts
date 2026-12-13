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
 * (c) (HOS-2803 / HOS-2799 T-2.9) No config sets `retry`. A retry turns a flaky
 *     test green on its second try, so the flake is never seen (the flake rule in
 *     `docs/guides/test-performance.md`, "Flaky tests"). Matched forms: `retry:`,
 *     a quoted or computed `'retry':` / `['retry']:` key, the shorthand
 *     `{ retry }`, and an assignment `x.retry = n`. This predicate also covers the
 *     root `vitest.config.ts` and `vitest.shared.config.ts`, which (a) and (b) do
 *     not scan, because a `retry` in the shared base reaches every config that
 *     merges it. Files in {@link RETRY_ALLOWLIST} are exempt; an allowlisted file
 *     that no longer sets `retry` fails too, so the entry is removed in the same
 *     change that removes the `retry` and the guard becomes strict.
 *     Repeating a suite to hunt a flake is what `.github/workflows/flake-hunt.yml`
 *     is for (`--retry` there is a deliberate, per-run CLI flag, not config).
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
 * - Configs outside the four roots, and the root `vitest.config.ts` (except for
 *   predicate (c), which reads the two root configs too).
 * - (c) is textual: a `retry` built at run time (`{ [key]: 1 }`, a spread of an
 *   object defined in another module, `mergeConfig` with an imported object that
 *   lives outside the scanned files) is not seen. A `retry` passed on the CLI
 *   (`vitest run --retry=1` in a package script) is not a config and is not seen.
 *
 * Fewer than {@link MIN_CONFIGS} configs found is an untrustworthy scan and fails
 * closed. Raise the floor when configs are added; lowering it needs a reason.
 *
 * Exit codes: 0 = clean; 1 = a violation or an untrustworthy scan.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * Number of configs the repository holds: 39 + the infra Worker, + the api QR
 * sweep config (HOS-2803 T-2.2), + `@repo/test-db` (HOS-2806 T-5.1).
 */
const MIN_CONFIGS = 42;
/** A vitest config file name. Exported, with the next two, for the pre-commit runner (HOS-2808). */
export const CONFIG_FILE = /(?:^|\/)vitest[^/]*\.config[^/]*\.[cm]?[jt]s$/;
/** A test file: never a config, even when its name matches {@link CONFIG_FILE}. */
export const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]s$/;
/** Roots whose configs predicates (a), (b) and (c) read. */
export const SCAN_ROOTS = ['apps/', 'packages/', 'scripts/', 'infra/'] as const;

/**
 * Root-level configs read by predicate (c) only. They do not go through the
 * worker helper themselves, so (a) and (b) would misjudge them.
 */
export const ROOT_RETRY_CONFIGS = ['vitest.config.ts', 'vitest.shared.config.ts'] as const;

/**
 * Configs allowed to keep a `retry` for now, each with the task that removes it.
 * Never add an entry: a new `retry` hides flakes (HOS-2799 phase 2, "Flake rule").
 */
// Empty since HOS-2803 T-2.8 removed service-core's `retry: 1`, after a
// retry=0 flake-hunt (10 attempts, 10,781 tests) found nothing it was hiding.
const RETRY_ALLOWLIST: ReadonlyMap<string, string> = new Map();

/** One predicate failure. */
export interface WorkerCapViolation {
    readonly predicate: 'a' | 'b' | 'c';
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
 * Blanks the content of every string and template literal except one that is
 * exactly `retry`, so `include: ['**\/retry.test.ts']` cannot read as a key while
 * a quoted `'retry':` key still can. Expects comment-free code.
 */
function blankStringsExceptRetry({ code }: { readonly code: string }): string {
    let out = '';
    let i = 0;
    while (i < code.length) {
        const ch = code[i] as string;
        if (ch === "'" || ch === '"' || ch === '`') {
            let j = i + 1;
            while (j < code.length && code[j] !== ch) j += code[j] === '\\' ? 2 : 1;
            const body = code.slice(i + 1, j);
            out += body === 'retry' ? `${ch}retry${ch}` : `${ch}${ch}`;
            i = j + 1;
        } else {
            out += ch;
            i += 1;
        }
    }
    return out;
}

/** The forms predicate (c) rejects; each runs on comment-free, string-blanked code. */
const RETRY_FORMS: readonly RegExp[] = [
    // `retry:`, `'retry':`, `"retry":`, `['retry']:` as an object key.
    /(?<=[{,]\s*)\[?\s*(?:retry|'retry'|"retry"|`retry`)\s*\]?\s*:/,
    // shorthand `{ retry }` / `{ a, retry, b }`.
    /(?<=[{,]\s*)retry\s*(?=[,}])/,
    // assignment `config.test.retry = 1` / `test['retry'] = 1`.
    /(?:\.retry|\[\s*(?:'retry'|"retry"|`retry`)\s*\])\s*=(?!=)/
];

/**
 * Tells whether a config's source sets `retry` (predicate (c)).
 *
 * @param input - The config source text.
 * @returns `true` when one of the {@link RETRY_FORMS} matches outside comments and strings.
 */
export function setsRetry({ source }: { readonly source: string }): boolean {
    const code = blankStringsExceptRetry({ code: stripComments({ source }) });
    return RETRY_FORMS.some((form) => form.test(code));
}

/**
 * Applies predicate (c) to one config, honouring the allowlist.
 *
 * @param input - The config path, its source text and the allowlist (injectable for tests).
 * @returns The violation found, if any.
 */
export function checkRetrySource({
    file,
    source,
    allowlist = RETRY_ALLOWLIST
}: {
    readonly file: string;
    readonly source: string;
    readonly allowlist?: ReadonlyMap<string, string>;
}): readonly WorkerCapViolation[] {
    const sets = setsRetry({ source });
    const allowed = allowlist.get(file);
    if (sets && allowed === undefined) {
        return [
            {
                predicate: 'c',
                file,
                detail: '`retry` is not allowed in a vitest config: it hides flaky tests. Fix the flake instead (docs/guides/test-performance.md, "Flaky tests"); to repeat a suite, dispatch .github/workflows/flake-hunt.yml'
            }
        ];
    }
    if (!sets && allowed !== undefined) {
        return [
            {
                predicate: 'c',
                file,
                detail: `no longer sets \`retry\`: remove its RETRY_ALLOWLIST entry in scripts/check-vitest-worker-cap.ts (${allowed})`
            }
        ];
    }
    return [];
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
    minConfigs,
    retryAllowlist
}: {
    readonly root?: string;
    readonly minConfigs?: number;
    readonly retryAllowlist?: ReadonlyMap<string, string>;
} = {}): { readonly exitCode: 0 | 1; readonly output: string } {
    const repoRoot = root ?? resolve(import.meta.dirname, '..');
    const floor = minConfigs ?? MIN_CONFIGS;
    const allowlist = retryAllowlist ?? RETRY_ALLOWLIST;
    const files = listConfigs({ root: repoRoot });
    const lines = [
        '=== GUARD: every vitest config caps its workers (HOS-2801) and sets no retry (HOS-2803) ==='
    ];
    if (files.length < floor) {
        lines.push(`ERROR: only ${files.length} config(s) found; expected at least ${floor}.`);
        return { exitCode: 1, output: lines.join('\n') };
    }
    const rootConfigs = ROOT_RETRY_CONFIGS.filter((file) => existsSync(join(repoRoot, file)));
    const violations = [
        ...files.flatMap((file) => {
            const source = readFileSync(join(repoRoot, file), 'utf8');
            return [
                ...checkConfigSource({ file, source }),
                ...checkRetrySource({ file, source, allowlist })
            ];
        }),
        ...rootConfigs.flatMap((file) =>
            checkRetrySource({
                file,
                source: readFileSync(join(repoRoot, file), 'utf8'),
                allowlist
            })
        )
    ];
    // An allowlisted file that is gone (renamed or deleted) is a stale entry too.
    const scanned = new Set<string>([...files, ...rootConfigs]);
    for (const [file, reason] of allowlist) {
        if (!scanned.has(file)) {
            violations.push({
                predicate: 'c',
                file,
                detail: `is on RETRY_ALLOWLIST but is not a scanned config: remove the entry (${reason})`
            });
        }
    }
    if (violations.length > 0) {
        for (const item of violations) {
            lines.push(`FAIL (${item.predicate}) ${item.file}: ${item.detail}`);
        }
        return { exitCode: 1, output: lines.join('\n') };
    }
    lines.push(
        `OK: ${files.length} vitest config(s) checked; no \`retry\` outside the allowlist (${allowlist.size} entr${allowlist.size === 1 ? 'y' : 'ies'}).`
    );
    return { exitCode: 0, output: lines.join('\n') };
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
    const { exitCode, output } = run();
    (exitCode === 0 ? console.log : console.error)(output);
    process.exit(exitCode);
}
