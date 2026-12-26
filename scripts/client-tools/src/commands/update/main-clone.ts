import pc from 'picocolors';
import { advanceCheckout, inspectCheckout } from '../../lib/checkout-advance.ts';
import { run } from '../../lib/exec.ts';
import { STAGING_BRANCH } from '../../lib/staging-clone.ts';

/** What happened to the main clone, as `--json` reports it. */
export interface MainCloneReport {
    readonly status: 'up-to-date' | 'updated' | 'would-update' | 'blocked' | 'failed';
    readonly checkout: string;
    readonly before: string | null;
    readonly wanted: string | null;
    readonly reason?: string;
    /** Whether the lockfile changed, which leaves its installed packages old. */
    readonly dependenciesChanged?: boolean;
}

/** Resolves the commit staging is on, fetching it unless this is a dry run. */
async function resolveWanted({
    cwd,
    dryRun
}: {
    readonly cwd: string;
    readonly dryRun: boolean;
}): Promise<string | null> {
    if (dryRun) {
        const remote = await run({
            command: 'git',
            args: ['ls-remote', 'origin', `refs/heads/${STAGING_BRANCH}`],
            cwd
        });
        return remote.ok ? remote.stdout.trim().split(/\s+/)[0] || null : null;
    }
    const fetched = await run({
        command: 'git',
        args: ['fetch', '--quiet', 'origin', STAGING_BRANCH],
        cwd,
        timeoutMs: 300_000
    });
    if (!fetched.ok) return null;
    const ref = await run({
        command: 'git',
        args: ['rev-parse', `refs/remotes/origin/${STAGING_BRANCH}`],
        cwd
    });
    return ref.ok ? ref.stdout.trim() || null : null;
}

/**
 * Brings the main clone's CODE up to date with staging, when that is safe.
 *
 * Other sessions stand in this checkout, so unlike the staging one it is never
 * reset: it only moves forward, and stays put on any doubt. Dependencies are
 * reported rather than installed, since an install rewrites packages that may be
 * in use.
 *
 * @param input.mainRepoPath - Absolute path of the main clone.
 * @param input.nestedRoots  - Worktrees living inside it.
 * @param input.dryRun       - Report without touching anything.
 * @param input.procRoot     - Process filesystem, overridable for tests.
 * @returns What happened.
 */
export async function updateMainClone({
    mainRepoPath,
    nestedRoots,
    dryRun,
    procRoot
}: {
    readonly mainRepoPath: string;
    readonly nestedRoots: readonly string[];
    readonly dryRun: boolean;
    readonly procRoot?: string;
}): Promise<MainCloneReport> {
    const checkout = mainRepoPath;
    const wanted = await resolveWanted({ cwd: checkout, dryRun });
    if (wanted === null) {
        const reason = `no pude consultar origin/${STAGING_BRANCH}`;
        return { status: 'failed', checkout, before: null, wanted, reason };
    }

    const verdict = await inspectCheckout({
        path: checkout,
        wanted,
        nestedRoots,
        procRoot
    });
    const base = { checkout, before: verdict.head, wanted };
    if (verdict.state === 'up-to-date') return { ...base, status: 'up-to-date' };
    if (verdict.state === 'blocked') {
        return { ...base, status: 'blocked', reason: verdict.reason };
    }
    if (dryRun) return { ...base, status: 'would-update' };

    const error = await advanceCheckout({ path: checkout, wanted, detached: verdict.detached });
    if (error !== null) return { ...base, status: 'failed', reason: error };

    const lock = await run({
        command: 'git',
        args: ['diff', '--name-only', verdict.head, wanted, '--', 'pnpm-lock.yaml'],
        cwd: checkout
    });
    return { ...base, status: 'updated', dependenciesChanged: lock.stdout.trim() !== '' };
}

/**
 * Renders the outcome for a person.
 *
 * @param input.report - What {@link updateMainClone} returned.
 * @returns The text to print, newline included.
 */
export function describeMainClone({ report }: { readonly report: MainCloneReport }): string {
    const short = (sha: string | null) => sha?.slice(0, 9) ?? '?';
    const move = `${short(report.before)} → ${short(report.wanted)}`;
    const lines = [`${pc.dim('principal ')}${report.checkout}`];
    switch (report.status) {
        case 'up-to-date':
            lines.push(`${pc.green('Ya estaba al día.')} ${pc.dim(short(report.before))}`);
            break;
        case 'updated':
            lines.push(`${pc.green('Actualizado.')} ${move}`);
            if (report.dependenciesChanged) {
                lines.push(
                    `${pc.yellow('Aviso:')} cambiaron las dependencias y no se reinstalaron. ` +
                        'Antes de correr tests o builds ahí: CI=true pnpm install'
                );
            }
            break;
        case 'would-update':
            lines.push(`${pc.dim('(--dry-run)')} ${move}`);
            break;
        case 'blocked':
            lines.push(`${pc.yellow('No se actualizó:')} ${report.reason}. ${pc.dim(move)}`);
            break;
        case 'failed':
            lines.push(`${pc.red('ERROR:')} ${report.reason}`);
            break;
    }
    return `${lines.join('\n')}\n`;
}
