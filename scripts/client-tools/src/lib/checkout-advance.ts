import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { findRepoWork } from './busy-processes.ts';
import { run } from './exec.ts';
import { STAGING_BRANCH } from './staging-clone.ts';
import { parseWorktreePorcelain } from './worktree.ts';

/** Whether a checkout can move to a newer commit without costing anyone work. */
export type AdvanceVerdict =
    | { readonly state: 'up-to-date'; readonly head: string }
    | { readonly state: 'ready'; readonly head: string; readonly detached: boolean }
    | { readonly state: 'blocked'; readonly head: string | null; readonly reason: string };

/** Files git leaves in its directory while an operation is half done. */
const OPERATIONS_IN_PROGRESS = [
    'MERGE_HEAD',
    'CHERRY_PICK_HEAD',
    'REVERT_HEAD',
    'BISECT_LOG',
    'rebase-merge',
    'rebase-apply',
    'index.lock'
] as const;

/** Ceiling for moving a checkout: killing git midway leaves a mixed tree. */
const ADVANCE_TIMEOUT_MS = 600_000;

/**
 * Decides whether a shared checkout may be moved to `wanted`.
 *
 * Every doubt blocks: a skipped update is retried an hour later, while a
 * checkout moved over someone's work is not undone.
 *
 * @param input.path        - The checkout.
 * @param input.wanted      - Commit it should land on.
 * @param input.nestedRoots - Worktrees living inside it.
 * @param input.procRoot    - Process filesystem, overridable for tests.
 * @returns The verdict, with the reason when it must stay put.
 */
export async function inspectCheckout({
    path,
    wanted,
    nestedRoots = [],
    procRoot
}: {
    readonly path: string;
    readonly wanted: string;
    readonly nestedRoots?: readonly string[];
    readonly procRoot?: string;
}): Promise<AdvanceVerdict> {
    const git = (...args: readonly string[]) =>
        run({ command: 'git', args, cwd: path, env: { GIT_OPTIONAL_LOCKS: '0' } });

    const headResult = await git('rev-parse', 'HEAD');
    if (!headResult.ok) return { state: 'blocked', head: null, reason: 'no pude leer su commit' };
    const head = headResult.stdout.trim();
    const blocked = (reason: string): AdvanceVerdict => ({ state: 'blocked', head, reason });

    const branchResult = await git('branch', '--show-current');
    if (!branchResult.ok) return blocked('no pude leer su rama');
    const branch = branchResult.stdout.trim();

    // Two checkouts on one branch share its ref: moving either leaves the other
    // on the new commit with the old files, which then reads as "up to date".
    if (branch !== '') {
        const listed = await git('worktree', 'list', '--porcelain');
        if (!listed.ok) return blocked('no pude listar los worktrees');
        const holders = parseWorktreePorcelain({ stdout: listed.stdout }).filter(
            (worktree) => worktree.branch === branch
        );
        if (holders.length > 1) {
            const paths = holders.map((worktree) => worktree.path).join(', ');
            return blocked(`la rama ${branch} está abierta en más de un checkout: ${paths}`);
        }
    }

    if (head === wanted) return { state: 'up-to-date', head };
    if (branch !== '' && branch !== STAGING_BRANCH) return blocked(`está en la rama ${branch}`);

    const gitDir = await git('rev-parse', '--absolute-git-dir');
    if (!gitDir.ok) return blocked('no pude leer su estado de git');
    const pending = OPERATIONS_IN_PROGRESS.find((name) =>
        existsSync(join(gitDir.stdout.trim(), name))
    );
    if (pending !== undefined) return blocked(`tiene una operación de git a medias (${pending})`);

    const status = await git('status', '--porcelain', '--untracked-files=no');
    if (!status.ok) return blocked('no pude leer sus cambios');
    if (status.stdout.trim() !== '') return blocked('tiene cambios sin commitear');

    // A dry run does not fetch, so `wanted` may not exist here yet. The last
    // known staging answers the same question: does HEAD carry its own commits?
    const known = await git('cat-file', '-e', `${wanted}^{commit}`);
    const target = known.ok ? wanted : `refs/remotes/origin/${STAGING_BRANCH}`;
    const ancestor = await git('merge-base', '--is-ancestor', head, target);
    if (!ancestor.ok) return blocked(`tiene commits que ${STAGING_BRANCH} no tiene`);

    const work = findRepoWork({ root: path, nestedRoots, procRoot });
    if (work === null) return blocked('no pude ver qué procesos lo están usando');
    const [first] = work;
    if (first !== undefined) return blocked(`lo está usando ${first.tool} (pid ${first.pid})`);

    return { state: 'ready', head, detached: branch === '' };
}

/**
 * Moves a checkout {@link inspectCheckout} declared ready.
 *
 * Git itself refuses to overwrite an untracked file; `--no-overwrite-ignore`
 * extends that to ignored ones, which it would otherwise replace silently.
 *
 * @param input.path     - The checkout.
 * @param input.wanted   - Commit to land on.
 * @param input.detached - Whether it sits on a detached HEAD.
 * @returns Git's error, or `null` when it moved.
 */
export async function advanceCheckout({
    path,
    wanted,
    detached
}: {
    readonly path: string;
    readonly wanted: string;
    readonly detached: boolean;
}): Promise<string | null> {
    const args = detached
        ? ['checkout', '--quiet', '--no-overwrite-ignore', '--detach', wanted]
        : ['merge', '--quiet', '--ff-only', '--no-overwrite-ignore', wanted];
    const moved = await run({ command: 'git', args, cwd: path, timeoutMs: ADVANCE_TIMEOUT_MS });
    return moved.ok ? null : moved.error;
}
