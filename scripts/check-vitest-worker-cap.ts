#!/usr/bin/env tsx

/**
 * @file check-vitest-worker-cap.ts
 * @description GUARD (HOS-2801 / HOS-2799 T-0.3): every vitest config sets its
 * worker count through `resolveTestWorkers` from `vitest.shared.config.ts`, so
 * the local safety cap and the `HOSPEDA_TEST_MAX_WORKERS` override apply to it.
 *
 * ## Predicates (per `vitest*.config*.ts` tracked under `apps/`, `packages/`, `scripts/`)
 *
 * (a) A numeric `maxWorkers: <n>` literal fails. It bypasses the cap.
 * (b) A config with neither `resolveTestWorkers(` nor `fileParallelism: false`
 *     fails. Serial configs (`fileParallelism: false`) run one file at a time
 *     and are exempt.
 *
 * Comments are stripped before matching, so a docblock that mentions
 * `maxWorkers: 1` is not a violation. The stripper is line-based and does not
 * understand strings, so a `//` inside a string literal hides the rest of that
 * line from the guard. It cannot see a config that builds `maxWorkers` through
 * a differently named helper: such a config fails (b) and must use the helper.
 *
 * Fewer than {@link MIN_CONFIGS} configs found is an untrustworthy scan and
 * fails closed.
 *
 * Exit codes: 0 = clean; 1 = a violation or an untrustworthy scan.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const MIN_CONFIGS = 30;
const CONFIG_FILE = /(?:^|\/)vitest[^/]*\.config[^/]*\.[cm]?ts$/;
const TEST_FILE = /\.(?:test|spec)\.[cm]?ts$/;
const SCAN_ROOTS = ['apps/', 'packages/', 'scripts/'] as const;

/** One predicate failure. */
export interface WorkerCapViolation {
    readonly predicate: 'a' | 'b';
    readonly file: string;
    readonly detail: string;
}

/** Remove block and line comments. Line-based; see the file header for the limit. */
function stripComments({ source }: { readonly source: string }): string {
    return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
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
    if (/\bmaxWorkers\s*:\s*\d/.test(code)) {
        violations.push({
            predicate: 'a',
            file,
            detail: 'numeric `maxWorkers` literal; use resolveTestWorkers({ ci, local }).workers'
        });
    }
    const usesHelper = /\bresolveTestWorkers\s*\(/.test(code);
    const isSerial = /\bfileParallelism\s*:\s*false\b/.test(code);
    if (!usesHelper && !isSerial) {
        violations.push({
            predicate: 'b',
            file,
            detail: 'neither resolveTestWorkers( nor fileParallelism: false'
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
