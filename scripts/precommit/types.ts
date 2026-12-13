/**
 * @file types.ts
 * @description Shared types of the staged-file pre-commit guard runner (HOS-2808,
 * HOS-2799 T-7.1). The runner reads the staged paths once, picks the guards whose globs
 * match them, and runs each guard in-process with the staged contents.
 */

/**
 * Status of one staged path, from `git diff --cached --name-status`. `T` is a type
 * change (a file turned into a symlink, or back): the path still has staged content.
 *
 * A rename is reported as two entries: the old path as `D` and the new path as `R`
 * (with `previousPath`), so a guard that tracks per-file state (a ratchet baseline)
 * sees the old path disappear.
 */
export type StagedStatus = 'A' | 'C' | 'M' | 'R' | 'D' | 'T';

/** One staged path. Paths are repo-relative and `/`-separated. */
export interface StagedFile {
    readonly path: string;
    readonly status: StagedStatus;
    /** For `R` and `C`: the source path. */
    readonly previousPath?: string;
}

/** One staged path handed to a guard, with its staged (index) content. */
export interface GuardFile extends StagedFile {
    /** Staged text; `null` when the path is deleted (`D`) or binary. */
    readonly content: string | null;
    /** True when the staged blob holds a NUL byte in its first 8000 bytes. */
    readonly binary: boolean;
}

/** Reads blobs by path, returning `null` for a path that is absent or binary. */
export type BlobReader = (input: {
    readonly paths: readonly string[];
}) => ReadonlyMap<string, string | null>;

/** What a guard receives. */
export interface GuardContext {
    /** Repo root (absolute). */
    readonly rootDir: string;
    /** The staged paths that matched this guard's globs, deletions included. */
    readonly files: readonly GuardFile[];
    /** Reads other paths from the index (the content about to be committed). */
    readonly readIndex: BlobReader;
    /** Reads paths from `HEAD` (the content before this commit). */
    readonly readHead: BlobReader;
}

/** What a guard returns. `messages` must name the file and the fix when `ok` is false. */
export interface GuardResult {
    readonly ok: boolean;
    readonly messages: readonly string[];
}

/** One registered pre-commit guard. */
export interface GuardEntry {
    /** Stable id, printed in the report. */
    readonly id: string;
    /** Repo-relative globs (`*`, `**`, `?`, `{a,b}`); the guard runs when any staged path matches. */
    readonly globs: readonly string[];
    /** Time budget in ms (at most 2000, spec section 6.4). Exceeding it prints a warning. */
    readonly budgetMs: number;
    /** Runs the guard over the matched staged files. */
    readonly run: (context: GuardContext) => Promise<GuardResult>;
}
