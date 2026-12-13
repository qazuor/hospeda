/**
 * @file run-staged-guards.ts
 * @description The one staged-file pre-commit guard runner (HOS-2808, HOS-2799 T-7.1,
 * spec section 6.4). `.husky/pre-commit` calls it; it never calls `check:guards`.
 *
 * 1. Reads the staged paths (`git diff --cached --name-status`, deletions and renames
 *    included, NUL-separated so paths with spaces are safe).
 * 2. Keeps the registry entries whose globs match at least one staged path.
 * 3. Reads the matched paths' staged contents in one `git cat-file --batch`.
 * 4. Runs each matched entry in-process (its imported `run()`, never a `tsx` spawn),
 *    prints its time, warns when it exceeds its budget, and exits 1 when any entry
 *    returns `ok: false` or throws.
 *
 * A commit that stages nothing a guard covers (a `.md` file alone) runs zero guards.
 *
 * Exit codes: 0 = every matched guard passed (or none matched); 1 = a guard failed.
 *
 * This module has no "am I the entry point" check: comparing `import.meta.url` (percent-
 * encoded) with `process.argv[1]` (raw) is false for a repo path holding a space or a
 * non-ASCII character, which made the hook skip every guard and exit 0. The hook runs
 * `cli.ts`, which calls {@link main} unconditionally.
 */

import { execFileSync } from 'node:child_process';
import { createBlobReader, listStagedFiles, readBlobs } from './git-index.js';
import { matchesAnyGlob } from './glob.js';
import { GUARDS } from './registry.js';
import type { BlobReader, GuardEntry, GuardFile, StagedFile } from './types.js';

/** One entry selected for this commit, with the staged files that matched it. */
export interface SelectedGuard {
    readonly entry: GuardEntry;
    readonly files: readonly StagedFile[];
}

/** Per-guard outcome, for the report and the tests. */
export interface GuardReport {
    readonly id: string;
    readonly ok: boolean;
    readonly ms: number;
    readonly overBudget: boolean;
    readonly fileCount: number;
    readonly messages: readonly string[];
}

/** I/O the runner needs, injectable for tests. */
export interface RunnerIo {
    readonly rootDir: string;
    /** Staged contents with a binary flag, for the matched paths. */
    readonly readStaged: (input: {
        readonly paths: readonly string[];
    }) => ReadonlyMap<string, { readonly content: string | null; readonly binary: boolean }>;
    readonly readIndex: BlobReader;
    readonly readHead: BlobReader;
    /** Monotonic clock in ms. */
    readonly now: () => number;
    readonly log: (line: string) => void;
    readonly error: (line: string) => void;
}

/**
 * Picks the entries whose globs match at least one staged path.
 *
 * @param input.entries - The registry
 * @param input.staged - The staged files
 * @returns The selected entries, in registry order
 */
export function selectGuards({
    entries,
    staged
}: {
    readonly entries: readonly GuardEntry[];
    readonly staged: readonly StagedFile[];
}): readonly SelectedGuard[] {
    const selected: SelectedGuard[] = [];
    for (const entry of entries) {
        const files = staged.filter((file) =>
            matchesAnyGlob({ path: file.path, globs: entry.globs })
        );
        if (files.length > 0) selected.push({ entry, files });
    }
    return selected;
}

/**
 * Runs the selected guards over the staged files and prints the report.
 *
 * @param input.entries - The registry
 * @param input.staged - The staged files
 * @param input.io - Git readers, clock and output
 * @returns The exit code and one report per guard that ran
 */
export async function runStagedGuards({
    entries,
    staged,
    io
}: {
    readonly entries: readonly GuardEntry[];
    readonly staged: readonly StagedFile[];
    readonly io: RunnerIo;
}): Promise<{ readonly exitCode: 0 | 1; readonly reports: readonly GuardReport[] }> {
    const start = io.now();
    const selected = selectGuards({ entries, staged });
    if (selected.length === 0) {
        io.log(
            `pre-commit guards: 0 of ${entries.length} matched ${staged.length} staged path(s).`
        );
        return { exitCode: 0, reports: [] };
    }

    const toRead = [
        ...new Set(
            selected.flatMap(({ files }) =>
                files.filter((file) => file.status !== 'D').map((file) => file.path)
            )
        )
    ];
    const contents = io.readStaged({ paths: toRead });

    const reports: GuardReport[] = [];
    for (const { entry, files } of selected) {
        const guardFiles: GuardFile[] = files.map((file) => {
            const record = file.status === 'D' ? undefined : contents.get(file.path);
            return { ...file, content: record?.content ?? null, binary: record?.binary ?? false };
        });
        const t0 = io.now();
        let ok: boolean;
        let messages: readonly string[];
        try {
            const result = await entry.run({
                rootDir: io.rootDir,
                files: guardFiles,
                readIndex: io.readIndex,
                readHead: io.readHead
            });
            ok = result.ok;
            messages = result.messages;
        } catch (error) {
            ok = false;
            messages = [
                `the guard threw: ${error instanceof Error ? error.message : String(error)}`
            ];
        }
        const ms = Math.round(io.now() - t0);
        const overBudget = ms > entry.budgetMs;
        reports.push({ id: entry.id, ok, ms, overBudget, fileCount: files.length, messages });
        const line = `  ${ok ? 'ok  ' : 'FAIL'} ${entry.id} (${ms} ms, ${files.length} file(s))`;
        if (ok) io.log(line);
        else io.error(line);
        for (const message of messages) (ok ? io.log : io.error)(`       ${message}`);
        if (overBudget) {
            io.error(
                `  WARNING: ${entry.id} took ${ms} ms, over its ${entry.budgetMs} ms budget. Make it cheaper or move it to CI only (spec section 6.4).`
            );
        }
    }
    const failed = reports.filter((report) => !report.ok).length;
    const total = Math.round(io.now() - start);
    io.log(
        `pre-commit guards: ${reports.length} of ${entries.length} ran in ${total} ms, ${failed} failed.`
    );
    return { exitCode: failed > 0 ? 1 : 0, reports };
}

/**
 * Builds the runner I/O over a real repository.
 *
 * @param input.rootDir - Repo root
 * @param input.log - Output for passing lines (defaults to stdout)
 * @param input.error - Output for failing lines (defaults to stderr)
 */
export function createGitIo({
    rootDir,
    log = (line) => console.log(line),
    error = (line) => console.error(line)
}: {
    readonly rootDir: string;
    readonly log?: (line: string) => void;
    readonly error?: (line: string) => void;
}): RunnerIo {
    return {
        rootDir,
        readStaged: ({ paths }) => readBlobs({ rootDir, revision: '', paths }),
        readIndex: createBlobReader({ rootDir, revision: '' }),
        readHead: createBlobReader({ rootDir, revision: 'HEAD' }),
        now: () => performance.now(),
        log,
        error
    };
}

/**
 * CLI entry: runs the registry over the index of the repository at `rootDir`.
 *
 * @param input.rootDir - Repo root (defaults to the toplevel of the cwd)
 * @param input.entries - The registry (defaults to {@link GUARDS})
 * @returns The exit code
 */
export async function main({
    rootDir = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim(),
    entries = GUARDS
}: {
    readonly rootDir?: string;
    readonly entries?: readonly GuardEntry[];
} = {}): Promise<0 | 1> {
    const { exitCode } = await runStagedGuards({
        entries,
        staged: listStagedFiles({ rootDir }),
        io: createGitIo({ rootDir })
    });
    return exitCode;
}
