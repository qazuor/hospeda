/**
 * Throwaway git repository for the pre-commit runner tests (HOS-2808).
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

/** A temp repo with helpers to write, stage and commit. */
export interface TempRepo {
    /** The directory that holds `root` (and anything else the test puts next to it). */
    readonly base: string;
    readonly root: string;
    readonly git: (input: { readonly args: readonly string[] }) => string;
    readonly write: (input: { readonly path: string; readonly content: string | Buffer }) => void;
    readonly cleanup: () => void;
}

/**
 * The environment for a child `git` (or a CLI that calls git). Inherited `GIT_*`
 * variables are dropped: when the suite runs inside a hook, `GIT_INDEX_FILE` and
 * `GIT_DIR` point at the OUTER repository and would redirect every command there.
 *
 * @returns A copy of `process.env` without `GIT_*`, plus a fixed identity
 */
export function cleanGitEnv(): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = {};
    for (const [key, value] of Object.entries(process.env)) {
        if (!key.startsWith('GIT_')) env[key] = value;
    }
    return {
        ...env,
        GIT_AUTHOR_NAME: 't',
        GIT_AUTHOR_EMAIL: 't@example.test',
        GIT_COMMITTER_NAME: 't',
        GIT_COMMITTER_EMAIL: 't@example.test'
    };
}

/**
 * Creates an empty repository with an identity and no hooks.
 *
 * @param input.baseName - Prefix of the temp directory (may hold spaces or non-ASCII)
 * @param input.repoDir - Name of the repo directory inside it
 * @returns The repo handle
 */
export function createTempRepo({
    baseName = 'precommit-runner-',
    repoDir = 'repo'
}: {
    readonly baseName?: string;
    readonly repoDir?: string;
} = {}): TempRepo {
    // The runner's own readers call git with process.env; drop the outer repo's GIT_*
    // there too (this worker process only) so they cannot reach the outer index either.
    for (const key of Object.keys(process.env)) {
        if (key.startsWith('GIT_')) delete process.env[key];
    }
    const base = mkdtempSync(join(tmpdir(), baseName));
    const root = join(base, repoDir);
    mkdirSync(root);
    const env = cleanGitEnv();
    const git = ({ args }: { readonly args: readonly string[] }): string =>
        execFileSync('git', [...args], { cwd: root, encoding: 'utf8', env });
    git({ args: ['init', '-q', '-b', 'main'] });
    git({ args: ['config', 'core.hooksPath', '/dev/null'] });
    git({ args: ['config', 'commit.gpgsign', 'false'] });
    return {
        base,
        root,
        git,
        write: ({ path, content }) => {
            const full = join(root, path);
            mkdirSync(dirname(full), { recursive: true });
            writeFileSync(full, content);
        },
        cleanup: () => rmSync(base, { recursive: true, force: true })
    };
}
