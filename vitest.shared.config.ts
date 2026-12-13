/**
 * Shared Vitest base configuration for the Hospeda monorepo.
 *
 * This file is the SINGLE SOURCE OF TRUTH for concurrency and pool settings.
 * Every vitest config sets its worker count through `resolveTestWorkers`.
 *
 * ## Machine-safety concurrency cap (SC-3 / SPEC-188 Track A)
 *
 * Peak concurrent test processes = turbo --concurrency x vitest workers.
 * leo-laptop (16 cores / 62 GB) hangs under >~57 simultaneous forks.
 *
 * Formula: safe_ceiling = cores - 4 = 16 - 4 = 12
 *   Split as: turbo concurrency 4 x 3 workers = 12 peak processes locally.
 *   Leaves 4 cores for the OS, IDE, and turbo orchestration overhead.
 *
 * Locally the worker count is clamped to {@link LOCAL_WORKER_CAP}. On GitHub
 * Actions (`GITHUB_ACTIONS === 'true'`) each config declares its own `ci` value.
 * `CI=true` alone does NOT select the `ci` value: this repo prefixes `CI=true`
 * on local commands (pnpm without a TTY), which must not lift the local cap.
 *
 * `HOSPEDA_TEST_MAX_WORKERS=<1-32>` overrides either one, but only where the
 * variable reaches the config process. Under turbo that means it is listed in
 * `turbo.json` `globalPassThroughEnv`.
 *
 * Fail-closed: an invalid override (not an integer from 1 to 32) throws when the
 * config loads, so a typo stops the run instead of silently using another value.
 *
 * @see docs/guides/test-performance.md for full rationale and re-measure procedure.
 */

import { existsSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { globSync } from 'glob';
import { z } from 'zod';

/** Hard ceiling for workers on a developer machine (spec HOS-2799 section 6.5, rule L-3). */
export const LOCAL_WORKER_CAP = 3;

/** Largest accepted value for an explicit override (spec HOS-2799 section 7.1). */
const MAX_OVERRIDE_WORKERS = 32;

/** Input for {@link resolveTestWorkers}. */
export interface ResolveTestWorkersInput {
    /** Worker count when `GITHUB_ACTIONS === 'true'`. Positive integer. */
    readonly ci: number;
    /** Worker count wanted locally; clamped to {@link LOCAL_WORKER_CAP}. */
    readonly local: number;
    /** Process env, injectable for tests. Defaults to `process.env`. */
    readonly env?: Readonly<Record<string, string | undefined>>;
    /**
     * Path of the calling vitest config. Used only for the CI log line.
     * Callers pass `import.meta.filename`.
     */
    readonly configPath?: string;
}

/** Output of {@link resolveTestWorkers}: the resolved count and where it came from. */
export interface ResolveTestWorkersOutput {
    /** The worker count to give vitest as `maxWorkers`. */
    readonly workers: number;
    /**
     * Which input decided `workers`: an override variable, the config's `ci`
     * value (GitHub Actions only), or its capped `local` value.
     */
    readonly source: 'HOSPEDA_TEST_MAX_WORKERS' | 'ci' | 'local';
}

const positiveInt = z.number().int().min(1);
const inputSchema = z.object({ ci: positiveInt, local: positiveInt });
const overrideSchema = z.coerce.number().int().min(1).max(MAX_OVERRIDE_WORKERS);

/**
 * Parses one override variable. An unset or blank variable is absent.
 *
 * @throws Error naming the variable when the value is not an integer from 1 to 32.
 */
function readOverride({
    name,
    raw
}: {
    readonly name: string;
    readonly raw: string | undefined;
}): number | undefined {
    if (raw === undefined || raw.trim() === '') return undefined;
    const parsed = overrideSchema.safeParse(raw.trim());
    if (!parsed.success) {
        throw new Error(
            `${name}=${JSON.stringify(raw)} is invalid: expected an integer from 1 to ${MAX_OVERRIDE_WORKERS}`
        );
    }
    return parsed.data;
}

/**
 * Resolves how many vitest workers one config may use.
 *
 * Precedence: `HOSPEDA_TEST_MAX_WORKERS` > `ci` (only when `GITHUB_ACTIONS === 'true'`;
 * `CI=true` alone does not count) > `min(local, LOCAL_WORKER_CAP)`.
 *
 * On GitHub Actions only, logs one line per call:
 * `[test-workers] <config path>: <n> (<source>)`. That line is how a CI run
 * proves which value actually reached vitest.
 *
 * Fail-closed: an invalid override throws here, i.e. when the config loads.
 *
 * @param input - The `ci` and `local` values for the config, plus injectable env.
 * @returns The worker count and its source.
 * @throws Error when `ci`/`local` are not positive integers, or an override is not 1-32
 *   (the message names the variable).
 */
export function resolveTestWorkers(input: ResolveTestWorkersInput): ResolveTestWorkersOutput {
    const { ci, local } = inputSchema.parse({ ci: input.ci, local: input.local });
    const env = input.env ?? process.env;

    const resolved = ((): ResolveTestWorkersOutput => {
        const primary = readOverride({
            name: 'HOSPEDA_TEST_MAX_WORKERS',
            raw: env.HOSPEDA_TEST_MAX_WORKERS
        });
        if (primary !== undefined) return { workers: primary, source: 'HOSPEDA_TEST_MAX_WORKERS' };
        if (env.GITHUB_ACTIONS === 'true') return { workers: ci, source: 'ci' };
        return { workers: Math.min(local, LOCAL_WORKER_CAP), source: 'local' };
    })();

    if (env.GITHUB_ACTIONS === 'true') {
        const where = input.configPath
            ? relative(import.meta.dirname, input.configPath) || input.configPath
            : '(unknown config)';
        // biome-ignore lint/suspicious/noConsole: build-time config has no logger; this CI-only line proves which worker count reached vitest (R-F0-1).
        console.log(`[test-workers] ${where}: ${resolved.workers} (${resolved.source})`);
    }
    return resolved;
}

/** Characters a glob reads as syntax; a resolved path must not carry them. */
const GLOB_META = /[[\]{}()*?!]/;

/** Input for {@link resolveStaticTestFiles}. */
export interface ResolveStaticTestFilesInput {
    /** Absolute package root; every path below is relative to it. */
    readonly root: string;
    /** Globs whose matches belong to the `static` project (e.g. `test/**\/*.guard.test.ts`). */
    readonly patterns: readonly string[];
    /** Globs never matched, whatever the patterns say (e.g. `test/e2e/**`). Not validated. */
    readonly ignore?: readonly string[];
    /**
     * Test files that are not matched by `patterns` but belong to the `static` project.
     * Each must exist and must not already be matched (fail-closed: a stale entry throws).
     */
    readonly extraFiles?: readonly string[];
    /**
     * Files matched by `patterns` that must stay in the main project because they need
     * its setupFiles or environment. Each must be matched (fail-closed: a stale entry throws).
     */
    readonly keepInMain?: readonly string[];
}

/**
 * Resolves the exact file list of a package's `static` vitest project (HOS-2799 T-7.6).
 *
 * The `static` project runs source-reading tests in `node` without setupFiles. Its files
 * must also be EXCLUDED from the main project, and vitest's `exclude` cannot re-include a
 * file, so both projects use this one resolved list: the static project includes it and
 * the main project excludes it. A file therefore runs exactly once and is never dropped.
 *
 * @param input - Package root, globs, an explicit extra list and the files kept in main.
 * @returns Sorted package-relative POSIX paths.
 * @throws Error naming every stale `extraFiles` or `keepInMain` entry.
 */
export function resolveStaticTestFiles(input: ResolveStaticTestFilesInput): readonly string[] {
    const { root, patterns, ignore = [], extraFiles = [], keepInMain = [] } = input;
    const matched = new Set(
        globSync([...patterns], { cwd: root, ignore: [...ignore], nodir: true, posix: true })
    );
    const problems: string[] = [];
    for (const file of keepInMain) {
        if (!matched.has(file))
            problems.push(`keepInMain entry matches no static pattern: ${file}`);
    }
    for (const file of extraFiles) {
        if (matched.has(file)) problems.push(`extraFiles entry is already matched: ${file}`);
        else if (!existsSync(resolve(root, file)))
            problems.push(`extraFiles entry does not exist: ${file}`);
    }
    const kept = new Set(keepInMain);
    const files = [...[...matched].filter((file) => !kept.has(file)), ...extraFiles].sort();
    // The list is handed to vitest's include/exclude, which read each entry as a glob.
    for (const file of files) {
        if (GLOB_META.test(file)) problems.push(`path has glob metacharacters: ${file}`);
    }
    if (problems.length > 0) {
        throw new Error(`static vitest project (${root}):\n  ${problems.join('\n  ')}`);
    }
    return files;
}

/**
 * Shared base test configuration.
 *
 * Use mergeConfig(sharedTestConfig, { test: { ...overrides } }) in each
 * package's vitest.config.ts. Do NOT spread this directly — mergeConfig
 * handles deep merging of arrays (setupFiles, include, etc.) correctly.
 *
 * It deliberately carries NO `maxWorkers`: each consuming config sets
 * `maxWorkers: resolveTestWorkers({ ci, local, configPath }).workers` itself,
 * so the worker-cap guard (scripts/check-vitest-worker-cap.ts) can see it.
 *
 * @example
 * ```ts
 * import { mergeConfig } from 'vitest/config';
 * import { resolveTestWorkers, sharedTestConfig } from '../../vitest.shared.config';
 *
 * export default mergeConfig(sharedTestConfig, {
 *   test: {
 *     maxWorkers: resolveTestWorkers({ ci: 3, local: 3, configPath: import.meta.filename }).workers,
 *     setupFiles: ['./test/setup.ts'],
 *   },
 * });
 * ```
 */
export const sharedTestConfig = {
    test: {
        /**
         * Use forks (child_process) pool.
         * - apps/api: forks required (threads segfaults — SIGSEGV measured 2026-06-02
         *   with better-auth native deps). Never change to threads for api.
         * - Pure schema/util packages: threads spike deferred to Track B (T-012).
         *   Keep forks as the safe default until each package is validated.
         *
         * Vitest 4 (HOS-28) removed `poolOptions`: the per-pool `maxForks` is now
         * the top-level `maxWorkers` option.
         */
        pool: 'forks' as const,
        /**
         * Extra V8 heap headroom per forked worker. Raised during the
         * apps/admin shard OOM investigation (HOS-80), whose real cause was an
         * infinite Radix focus-trap loop rather than heap pressure.
         *
         * Vitest 4 (HOS-28): `execArgv` moved from `poolOptions.forks.execArgv`
         * to the top-level `execArgv` option as part of the pool rework.
         */
        execArgv: ['--max-old-space-size=4096']
    }
} as const;
