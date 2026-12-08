/**
 * @fileoverview Tests for `scripts/ci/start-flake-hunt.sh` (HOS-2803, T-2.9): argument
 * handling (dry run and every rejection), and a real run against a local bare remote
 * that proves the push carries the request file while the caller's working tree,
 * HEAD, branches and worktree list stay exactly as they were.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseRequestFile, REQUEST_FILE } from '../ci/flake-hunt-inputs.js';

const repoRoot = path.resolve(import.meta.dirname, '../..');
const SCRIPT = path.join(repoRoot, 'scripts/ci/start-flake-hunt.sh');
const GIT_ENV = {
    ...process.env,
    GIT_AUTHOR_NAME: 'test',
    GIT_AUTHOR_EMAIL: 'test@example.invalid',
    GIT_COMMITTER_NAME: 'test',
    GIT_COMMITTER_EMAIL: 'test@example.invalid'
};
/**
 * Dry-run flags. The remote does not exist, so a dry run that stopped being one could
 * never push to the real origin from these tests (they run in this repository).
 */
const DRY = ['--dry-run', '--remote', '/nonexistent/flake-hunt-test-remote'] as const;
const tempDirs: string[] = [];

afterEach(() => {
    for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** Runs the script; returns status and both streams. */
function start({
    args,
    cwd = repoRoot
}: {
    readonly args: readonly string[];
    readonly cwd?: string;
}) {
    const result = spawnSync('bash', [SCRIPT, ...args], { cwd, encoding: 'utf8', env: GIT_ENV });
    return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** Runs git in a directory and returns trimmed stdout. */
function git({ cwd, args }: { readonly cwd: string; readonly args: readonly string[] }): string {
    return execFileSync('git', [...args], { cwd, encoding: 'utf8', env: GIT_ENV }).trim();
}

/** Extracts the request JSON a dry run prints after the `request:` line. */
function printedRequest(stdout: string): unknown {
    const start_ = stdout.indexOf('{');
    const end = stdout.lastIndexOf('}');
    return JSON.parse(stdout.slice(start_, end + 1));
}

describe('argument handling (dry run)', () => {
    it('prints a typed request and a flake-hunt/ branch, and creates nothing', () => {
        const result = start({
            args: [
                ...DRY,
                'origin/staging',
                'package=@repo/service-core',
                'task=test',
                'files=AiChatWidget test/a.test.ts',
                'repeat=10',
                'retry=0',
                'shuffle=true',
                'with_postgres=false'
            ]
        });
        expect(result.status).toBe(0);
        expect(result.stdout).toMatch(/^branch: {3}flake-hunt\/repo-service-core-\d{8}-\d{6}$/m);
        expect(result.stdout).toContain('(dry run: nothing created or pushed)');
        const request = printedRequest(result.stdout);
        expect(request).toEqual({
            package: '@repo/service-core',
            task: 'test',
            files: 'AiChatWidget test/a.test.ts',
            repeat: 10,
            retry: 0,
            shuffle: true,
            with_postgres: false
        });
        expect(parseRequestFile({ text: JSON.stringify(request) }).ok).toBe(true);
    });

    it('writes a shard as a string, names it in the branch, and the workflow reads it', () => {
        const result = start({
            args: [
                ...DRY,
                'origin/staging',
                'package=hospeda-api',
                'task=test:integration',
                'with_postgres=true',
                'shard=3/4',
                'repeat=20'
            ]
        });
        expect(result.status).toBe(0);
        expect(result.stdout).toMatch(
            /^branch: {3}flake-hunt\/hospeda-api-shard-3-4-\d{8}-\d{6}$/m
        );
        const request = printedRequest(result.stdout);
        expect(request).toEqual({
            package: 'hospeda-api',
            task: 'test:integration',
            with_postgres: true,
            shard: '3/4',
            repeat: 20
        });
        const parsed = parseRequestFile({ text: JSON.stringify(request) });
        expect(parsed.ok && parsed.value.shard).toBe('3/4');
    });

    it('passes a bad shard through unchanged, for the workflow to reject with its message', () => {
        const result = start({ args: [...DRY, 'HEAD', 'package=x', 'shard=6/5'] });
        expect(result.status).toBe(0);
        expect(printedRequest(result.stdout)).toEqual({ package: 'x', shard: '6/5' });
    });

    it('keeps a non-numeric repeat as text, so the workflow rejects it with its own message', () => {
        const result = start({ args: [...DRY, 'HEAD', 'package=x', 'repeat=ten'] });
        expect(printedRequest(result.stdout)).toEqual({ package: 'x', repeat: 'ten' });
    });

    it('accepts an explicit flake-hunt/ branch', () => {
        const result = start({
            args: [...DRY, '--branch', 'flake-hunt/my-hunt', 'HEAD', 'package=x']
        });
        expect(result.status).toBe(0);
        expect(result.stdout).toContain('branch:   flake-hunt/my-hunt');
    });

    it.each([
        ['no arguments', [], ''],
        ['a key=value where the base ref goes', ['package=x'], 'must be the base ref'],
        ['a missing package', ['HEAD', 'repeat=3'], 'package=<workspace name> is required'],
        [
            'an unknown key',
            ['HEAD', 'package=x', 'config=vitest.config.ts'],
            "unknown key 'config'"
        ],
        ['a duplicated key', ['HEAD', 'package=x', 'package=y'], "key 'package' given twice"],
        [
            'a duplicated shard',
            ['HEAD', 'package=x', 'shard=1/5', 'shard=2/5'],
            "key 'shard' given twice"
        ],
        ['a misspelled shard key', ['HEAD', 'package=x', 'shards=1/5'], "unknown key 'shards'"],
        ['a bare word', ['HEAD', 'package=x', 'oops'], "expected key=value, got 'oops'"],
        ['an unknown option', ['--force', 'HEAD', 'package=x'], 'unknown option --force'],
        [
            'a branch outside flake-hunt/',
            ['--branch', 'staging', 'HEAD', 'package=x'],
            'must start with flake-hunt/'
        ]
    ])('exits 2 on %s', (_label, args, message) => {
        const result = start({ args: args.length > 0 ? [...DRY, ...args] : [] });
        expect(result.status).toBe(2);
        expect(result.stderr).toContain(message);
    });
});

/** A caller repository with a dirty tree and a bare remote it can push to. */
function makeCallerAndRemote({ withWorkflow }: { readonly withWorkflow: boolean }) {
    const root = mkdtempSync(path.join(tmpdir(), 'start-flake-hunt-'));
    tempDirs.push(root);
    const caller = path.join(root, 'caller');
    const remote = path.join(root, 'remote.git');
    mkdirSync(caller);
    git({ cwd: root, args: ['init', '-q', '--bare', remote] });
    git({ cwd: caller, args: ['init', '-q', '-b', 'work'] });
    if (withWorkflow) {
        mkdirSync(path.join(caller, '.github/workflows'), { recursive: true });
        writeFileSync(path.join(caller, '.github/workflows/flake-hunt.yml'), 'name: Flake hunt\n');
    }
    writeFileSync(path.join(caller, 'a.txt'), 'committed\n');
    git({ cwd: caller, args: ['add', '-A'] });
    git({ cwd: caller, args: ['commit', '-q', '-m', 'base'] });
    // Uncommitted work the script must not touch.
    writeFileSync(path.join(caller, 'a.txt'), 'edited, not committed\n');
    writeFileSync(path.join(caller, 'new.txt'), 'untracked\n');
    git({ cwd: caller, args: ['add', 'new.txt'] });
    return { caller, remote };
}

/** Everything about the caller's checkout the script must leave alone. */
function snapshot(caller: string) {
    return {
        status: git({ cwd: caller, args: ['status', '--porcelain'] }),
        head: git({ cwd: caller, args: ['rev-parse', 'HEAD'] }),
        branch: git({ cwd: caller, args: ['symbolic-ref', '--short', 'HEAD'] }),
        branches: git({ cwd: caller, args: ['branch', '--list'] }),
        worktrees: git({ cwd: caller, args: ['worktree', 'list', '--porcelain'] })
    };
}

describe('a real run against a local remote', () => {
    it('pushes one commit with the request file and leaves the caller untouched', () => {
        const { caller, remote } = makeCallerAndRemote({ withWorkflow: true });
        const before = snapshot(caller);
        const result = start({
            cwd: caller,
            args: [
                '--remote',
                remote,
                '--branch',
                'flake-hunt/test',
                'HEAD',
                'package=x',
                'repeat=3'
            ]
        });
        expect(result.stderr).toBe('');
        expect(result.status).toBe(0);
        expect(snapshot(caller)).toEqual(before);

        const pushed = git({ cwd: remote, args: ['rev-parse', 'refs/heads/flake-hunt/test'] });
        expect(git({ cwd: remote, args: ['rev-parse', `${pushed}^`] })).toBe(before.head);
        expect(git({ cwd: remote, args: ['show', '--name-only', '--format=', pushed] })).toBe(
            REQUEST_FILE
        );
        const request = git({ cwd: remote, args: ['show', `${pushed}:${REQUEST_FILE}`] });
        expect(JSON.parse(request)).toEqual({ package: 'x', repeat: 3 });
    });

    it('fails on a branch name collision and leaves no temporary worktree behind', () => {
        const { caller, remote } = makeCallerAndRemote({ withWorkflow: true });
        const tmp = mkdtempSync(path.join(tmpdir(), 'start-flake-hunt-tmp-'));
        tempDirs.push(tmp);
        const args = ['--remote', remote, '--branch', 'flake-hunt/same', 'HEAD', 'package=x'];
        const first = spawnSync('bash', [SCRIPT, ...args], {
            cwd: caller,
            encoding: 'utf8',
            env: { ...GIT_ENV, TMPDIR: tmp }
        });
        expect(first.status).toBe(0);
        const pushedFirst = git({ cwd: remote, args: ['rev-parse', 'refs/heads/flake-hunt/same'] });
        const before = snapshot(caller);

        // A different request, so the second commit differs from the pushed one.
        const second = spawnSync('bash', [SCRIPT, ...args, 'repeat=5'], {
            cwd: caller,
            encoding: 'utf8',
            env: { ...GIT_ENV, TMPDIR: tmp }
        });

        expect(second.status).not.toBe(0);
        expect(git({ cwd: remote, args: ['rev-parse', 'refs/heads/flake-hunt/same'] })).toBe(
            pushedFirst
        );
        expect(snapshot(caller)).toEqual(before);
        expect(readdirSync(tmp).filter((name) => name.startsWith('flake-hunt.'))).toEqual([]);
    });

    it('refreshes a stale remote-tracking base before hunting on it', () => {
        const { caller, remote } = makeCallerAndRemote({ withWorkflow: true });
        git({ cwd: caller, args: ['remote', 'add', 'up', remote] });
        git({ cwd: caller, args: ['push', '-q', 'up', 'HEAD:refs/heads/main'] });
        git({ cwd: caller, args: ['fetch', '-q', 'up'] });
        // Someone else advances up/main; the caller's up/main is now stale.
        const other = path.join(path.dirname(remote), 'other');
        git({ cwd: path.dirname(remote), args: ['clone', '-q', '-b', 'main', remote, other] });
        writeFileSync(path.join(other, 'b.txt'), 'newer\n');
        git({ cwd: other, args: ['add', 'b.txt'] });
        git({ cwd: other, args: ['commit', '-q', '-m', 'newer'] });
        git({ cwd: other, args: ['push', '-q', 'origin', 'HEAD:refs/heads/main'] });
        const newest = git({ cwd: other, args: ['rev-parse', 'HEAD'] });

        const result = start({
            cwd: caller,
            args: ['--remote', 'up', '--branch', 'flake-hunt/fresh', 'up/main', 'package=x']
        });

        expect(result.status).toBe(0);
        const pushed = git({ cwd: remote, args: ['rev-parse', 'refs/heads/flake-hunt/fresh'] });
        expect(git({ cwd: remote, args: ['rev-parse', `${pushed}^`] })).toBe(newest);
    });

    it('prints the resolved commit before pushing', () => {
        const { caller, remote } = makeCallerAndRemote({ withWorkflow: true });
        const head = git({ cwd: caller, args: ['rev-parse', '--short', 'HEAD'] });
        const result = start({
            cwd: caller,
            args: ['--remote', remote, '--branch', 'flake-hunt/show', 'HEAD', 'package=x']
        });
        expect(result.status).toBe(0);
        expect(result.stdout).toMatch(new RegExp(`^commit: {3}${head} \\S+ base$`, 'm'));
    });

    it('refuses a base that predates the workflow, and pushes nothing', () => {
        const { caller, remote } = makeCallerAndRemote({ withWorkflow: false });
        const before = snapshot(caller);
        const result = start({ cwd: caller, args: ['--remote', remote, 'HEAD', 'package=x'] });
        expect(result.status).toBe(1);
        expect(result.stderr).toContain('has no .github/workflows/flake-hunt.yml');
        expect(git({ cwd: remote, args: ['for-each-ref'] })).toBe('');
        expect(snapshot(caller)).toEqual(before);
    });
});
