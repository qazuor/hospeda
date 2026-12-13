/**
 * Throwaway git repository for the pre-commit runner tests (HOS-2808).
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

/** A temp repo with helpers to write, stage and commit. */
export interface TempRepo {
    readonly root: string;
    readonly git: (args: readonly string[]) => string;
    readonly write: (input: { readonly path: string; readonly content: string | Buffer }) => void;
    readonly cleanup: () => void;
}

/**
 * Creates an empty repository with an identity and no hooks.
 *
 * @returns The repo handle
 */
export function createTempRepo(): TempRepo {
    const root = mkdtempSync(join(tmpdir(), 'precommit-runner-'));
    const git = (args: readonly string[]): string =>
        execFileSync('git', [...args], {
            cwd: root,
            encoding: 'utf8',
            env: {
                ...process.env,
                GIT_AUTHOR_NAME: 't',
                GIT_AUTHOR_EMAIL: 't@example.test',
                GIT_COMMITTER_NAME: 't',
                GIT_COMMITTER_EMAIL: 't@example.test'
            }
        });
    git(['init', '-q', '-b', 'main']);
    git(['config', 'core.hooksPath', '/dev/null']);
    git(['config', 'commit.gpgsign', 'false']);
    return {
        root,
        git,
        write: ({ path, content }) => {
            const full = join(root, path);
            mkdirSync(dirname(full), { recursive: true });
            writeFileSync(full, content);
        },
        cleanup: () => rmSync(root, { recursive: true, force: true })
    };
}
