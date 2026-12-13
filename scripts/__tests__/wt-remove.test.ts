/**
 * @fileoverview
 * Regression tests for `scripts/worktree/wt-remove.sh` branch resolution.
 *
 * Bug: on a worktree with a detached HEAD, `git rev-parse --abbrev-ref HEAD`
 * printed the literal "HEAD", so the script tried to delete a branch named
 * "HEAD" and silently left the worktree's real branch behind (local and remote).
 * The fix falls back to the branch recorded in the worktree state file, and
 * deletes that branch only when it is merged.
 *
 * Each test builds a scratch repository with a real linked worktree and runs
 * the actual script against it. There is no project config in the scratch repo,
 * so the script skips the server and database steps.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const script = path.join(root, 'scripts', 'worktree', 'wt-remove.sh');
const scratchDirs: string[] = [];

interface Scratch {
    readonly main: string;
    readonly worktree: string;
    readonly git: (...args: string[]) => string;
    readonly branches: () => string[];
    readonly remoteBranches: () => string[];
}

/**
 * Creates a main repository plus one linked worktree on branch `feat`, with a
 * bare `origin` that holds both `main` and `feat`.
 */
function scratch({ unmergedCommit }: { readonly unmergedCommit: boolean }): Scratch {
    const base = mkdtempSync(path.join(tmpdir(), 'wt-remove-'));
    scratchDirs.push(base);
    const main = path.join(base, 'main');
    const worktree = path.join(base, 'wt');
    mkdirSync(main);
    const run = (cwd: string, args: string[]): string =>
        execFileSync(
            'git',
            ['-c', 'user.email=test@example.com', '-c', 'user.name=test', ...args],
            { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
        ).trim();
    run(main, ['init', '-q', '-b', 'main']);
    // Real worktrees gitignore their state file; without this the script sees a
    // dirty worktree and aborts before reaching the branch step.
    writeFileSync(path.join(main, '.gitignore'), '.claude/worktree-state.local.json\n');
    run(main, ['add', '.gitignore']);
    run(main, ['commit', '-q', '--no-verify', '-m', 'init']);
    run(main, ['worktree', 'add', '-q', '-b', 'feat', worktree]);
    if (unmergedCommit) {
        writeFileSync(path.join(worktree, 'work.txt'), 'unmerged work\n');
        run(worktree, ['add', 'work.txt']);
        run(worktree, ['commit', '-q', '--no-verify', '-m', 'work']);
    }
    const origin = path.join(base, 'origin.git');
    run(base, ['init', '-q', '--bare', origin]);
    run(main, ['remote', 'add', 'origin', origin]);
    run(main, ['push', '-q', 'origin', 'main', 'feat']);
    return {
        main,
        worktree,
        git: (...args: string[]) => run(main, args),
        branches: () =>
            run(main, ['branch', '--format=%(refname:short)']).split('\n').filter(Boolean),
        remoteBranches: () =>
            run(origin, ['branch', '--format=%(refname:short)']).split('\n').filter(Boolean)
    };
}

/** Writes the state file that wt-create records for a new worktree. */
function writeState({ worktree, branch }: { readonly worktree: string; readonly branch: string }) {
    mkdirSync(path.join(worktree, '.claude'), { recursive: true });
    writeFileSync(
        path.join(worktree, '.claude', 'worktree-state.local.json'),
        JSON.stringify({ branch, createdAt: null, servers: [], db: null })
    );
}

/** Runs the real script against a worktree and returns its combined output. */
function remove({
    main,
    worktree,
    args = []
}: {
    readonly main: string;
    readonly worktree: string;
    readonly args?: readonly string[];
}) {
    const result = spawnSync('bash', [script, worktree, ...args], {
        cwd: main,
        encoding: 'utf8'
    });
    return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

afterEach(() => {
    for (const dir of scratchDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('wt-remove.sh branch deletion', () => {
    it('deletes the checked-out branch of an attached worktree', () => {
        // Arrange
        const s = scratch({ unmergedCommit: false });

        // Act
        const { status, output } = remove({ main: s.main, worktree: s.worktree });

        // Assert
        expect(status).toBe(0);
        expect(output).toContain('deleting local branch feat');
        expect(s.branches()).toEqual(['main']);
    });

    it('deletes the recorded branch of a detached worktree instead of a branch named HEAD', () => {
        // Arrange
        const s = scratch({ unmergedCommit: false });
        writeState({ worktree: s.worktree, branch: 'feat' });
        execFileSync('git', ['checkout', '-q', '--detach'], { cwd: s.worktree });

        // Act
        const { status, output } = remove({ main: s.main, worktree: s.worktree });

        // Assert
        expect(status).toBe(0);
        expect(output).not.toContain("branch 'HEAD'");
        expect(output).toContain('detached HEAD; created on feat');
        expect(s.branches()).toEqual(['main']);
    });

    it('keeps an unmerged recorded branch of a detached worktree even with --force', () => {
        // Arrange
        const s = scratch({ unmergedCommit: true });
        writeState({ worktree: s.worktree, branch: 'feat' });
        execFileSync('git', ['checkout', '-q', '--detach'], { cwd: s.worktree });

        // Act
        const { status, output } = remove({
            main: s.main,
            worktree: s.worktree,
            args: ['--force']
        });

        // Assert
        expect(status).toBe(0);
        expect(output).toContain("kept: git refused to delete 'feat'");
        expect(s.branches()).toEqual(['feat', 'main']);
    });

    it('deletes no branch when a detached worktree has no recorded branch', () => {
        // Arrange
        const s = scratch({ unmergedCommit: false });
        execFileSync('git', ['checkout', '-q', '--detach'], { cwd: s.worktree });

        // Act
        const { status, output } = remove({ main: s.main, worktree: s.worktree });

        // Assert
        expect(status).toBe(0);
        expect(output).toContain('no branch to delete');
        expect(output).not.toContain("branch 'HEAD'");
        expect(s.branches()).toEqual(['feat', 'main']);
    });
    it('deletes the remote copy of a merged recorded branch with --remote', () => {
        // Arrange
        const s = scratch({ unmergedCommit: false });
        writeState({ worktree: s.worktree, branch: 'feat' });
        execFileSync('git', ['checkout', '-q', '--detach'], { cwd: s.worktree });

        // Act
        const { status } = remove({ main: s.main, worktree: s.worktree, args: ['--remote'] });

        // Assert
        expect(status).toBe(0);
        expect(s.branches()).toEqual(['main']);
        expect(s.remoteBranches()).toEqual(['main']);
    });

    it('keeps the remote copy when the recorded branch was kept as unmerged', () => {
        // Arrange
        const s = scratch({ unmergedCommit: true });
        writeState({ worktree: s.worktree, branch: 'feat' });
        execFileSync('git', ['checkout', '-q', '--detach'], { cwd: s.worktree });

        // Act
        const { status, output } = remove({
            main: s.main,
            worktree: s.worktree,
            args: ['--force', '--remote']
        });

        // Assert
        expect(status).toBe(0);
        expect(output).toContain('keeping remote branch origin/feat');
        expect(s.remoteBranches()).toEqual(['feat', 'main']);
    });

    it('keeps the remote copy when the recorded branch is already gone locally', () => {
        // Arrange: origin/feat holds unmerged work; the local branch was deleted by hand.
        const s = scratch({ unmergedCommit: true });
        writeState({ worktree: s.worktree, branch: 'feat' });
        execFileSync('git', ['checkout', '-q', '--detach'], { cwd: s.worktree });
        s.git('branch', '-D', 'feat');

        // Act
        const { status, output } = remove({
            main: s.main,
            worktree: s.worktree,
            args: ['--remote']
        });

        // Assert
        expect(status).toBe(0);
        expect(output).toContain('keeping remote branch origin/feat');
        expect(s.remoteBranches()).toEqual(['feat', 'main']);
    });

    it('keeps an unmerged attached branch without --force', () => {
        // Arrange
        const s = scratch({ unmergedCommit: true });

        // Act
        const { status, output } = remove({ main: s.main, worktree: s.worktree });

        // Assert
        expect(status).toBe(0);
        expect(output).toContain("kept: branch 'feat' is not fully merged");
        expect(s.branches()).toEqual(['feat', 'main']);
    });

    it('deletes an unmerged attached branch with --force', () => {
        // Arrange
        const s = scratch({ unmergedCommit: true });

        // Act
        const { status } = remove({ main: s.main, worktree: s.worktree, args: ['--force'] });

        // Assert
        expect(status).toBe(0);
        expect(s.branches()).toEqual(['main']);
    });
});
