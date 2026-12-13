/**
 * @fileoverview
 * Regression tests for `scripts/worktree/wt-servers.sh stop`.
 *
 * Bug: `stop` sent one SIGTERM to each server's process group and reported
 * "stopped" as soon as the signal was delivered. A dev server that ignores
 * SIGTERM, or one that left its process group, kept running. On 2026-12-07 the
 * admin's vite survived `wt-remove`, kept port 3100 busy and ran from a deleted
 * directory until it was killed by hand with SIGKILL.
 *
 * Each test builds a scratch repository with a project config, starts real
 * processes through `wt-servers.sh start`, and runs the real `stop`.
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const script = path.join(root, 'scripts', 'worktree', 'wt-servers.sh');
const scratchDirs: string[] = [];
const leftoverPids: number[] = [];

/** A command that listens on `{port}` and ignores SIGTERM (like the admin's vite). */
const IGNORES_TERM = `python3 -c "import signal,socket,time; signal.signal(signal.SIGTERM, signal.SIG_IGN); s=socket.socket(); s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1); s.bind(('127.0.0.1', {port})); s.listen(); time.sleep(300)"`;
/** A listener on `{port}` that runs in its own session, outside the tracked group. */
const ESCAPES_GROUP = `bash -c 'setsid python3 -m http.server {port} --bind 127.0.0.1 >/dev/null 2>&1 & sleep 300'`;
/** An ordinary server that exits on SIGTERM. */
const WELL_BEHAVED = `python3 -m http.server {port} --bind 127.0.0.1`;

/** Returns a TCP port that is free right now. */
async function freePort(): Promise<number> {
    return await new Promise((resolve, reject) => {
        const server = createServer();
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const address = server.address();
            const port = typeof address === 'object' && address !== null ? address.port : 0;
            server.close(() => resolve(port));
        });
    });
}

/** True while something accepts connections on the port. */
function listening(port: number): boolean {
    const probe = spawnSync('bash', ['-c', `exec 3<>/dev/tcp/127.0.0.1/${port}`], {
        stdio: 'ignore'
    });
    return probe.status === 0;
}

/** True while the pid exists. */
function alive(pid: number): boolean {
    try {
        process.kill(pid, 0);
        return true;
    } catch {
        return false;
    }
}

/** Pids listening on the port, as `ss` reports them. */
function listenerPids(port: number): number[] {
    const out = spawnSync('ss', ['-ltnpH', `sport = :${port}`], { encoding: 'utf8' }).stdout;
    return [...out.matchAll(/pid=(\d+)/g)].map((m) => Number(m[1]));
}

/** Polls until the condition holds or the timeout passes. */
async function until(check: () => boolean, timeoutMs = 10_000): Promise<boolean> {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
        if (check()) return true;
        await new Promise((r) => setTimeout(r, 100));
    }
    return check();
}

/** Creates a scratch repo whose single server runs `startCmd`. */
function scratchRepo({ startCmd }: { readonly startCmd: string }): string {
    const repo = mkdtempSync(path.join(tmpdir(), 'wt-servers-'));
    scratchDirs.push(repo);
    execFileSync('git', ['init', '-q'], { cwd: repo });
    mkdirSync(path.join(repo, '.claude'));
    writeFileSync(
        path.join(repo, '.claude', 'project.config.json'),
        JSON.stringify({ servers: [{ name: 'app', startCmd, portMethod: 'flag' }] })
    );
    return repo;
}

/** Runs the real script in the repo. */
function wtServers({ repo, args }: { readonly repo: string; readonly args: readonly string[] }) {
    const result = spawnSync('bash', [script, ...args], {
        cwd: repo,
        encoding: 'utf8',
        env: { ...process.env, WT_STOP_GRACE_SECONDS: '1' }
    });
    return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

/** Starts the server and waits until it listens. Records its pids for cleanup. */
async function start({ repo, port }: { readonly repo: string; readonly port: number }) {
    const started = wtServers({ repo, args: ['start', String(port)] });
    expect(started.status).toBe(0);
    expect(await until(() => listening(port))).toBe(true);
    const state = JSON.parse(
        readFileSync(path.join(repo, '.claude', 'worktree-state.local.json'), 'utf8')
    ) as { servers: { pid: number }[] };
    // Deduplicated: `setsid bash -c "exec <cmd>"` started from a script does not
    // fork, so the recorded pgid usually IS the listener `ss` reports. A
    // duplicate pid got SIGKILLed twice, and the second kill threw ESRCH
    // whenever init had already reaped the first (HOS-2959).
    const pids = [...new Set([...state.servers.map((s) => s.pid), ...listenerPids(port)])];
    leftoverPids.push(...pids);
    return pids;
}

afterEach(() => {
    for (const pid of leftoverPids.splice(0)) {
        try {
            process.kill(pid, 'SIGKILL');
        } catch {
            // already gone
        }
    }
    for (const dir of scratchDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('wt-servers.sh stop', () => {
    it('stops a well-behaved server', async () => {
        // Arrange
        const port = await freePort();
        const repo = scratchRepo({ startCmd: WELL_BEHAVED });
        const pids = await start({ repo, port });

        // Act
        const { status, output } = wtServers({ repo, args: ['stop'] });

        // Assert
        expect(status).toBe(0);
        expect(output).toContain('stopped app');
        expect(output).not.toContain('SIGKILL');
        expect(await until(() => !listening(port))).toBe(true);
        expect(pids.filter(alive)).toEqual([]);
    });

    it('kills a server that ignores SIGTERM instead of reporting it stopped', async () => {
        // Arrange
        const port = await freePort();
        const repo = scratchRepo({ startCmd: IGNORES_TERM });
        const pids = await start({ repo, port });

        // Act
        const { status, output } = wtServers({ repo, args: ['stop'] });

        // Assert
        expect(status).toBe(0);
        expect(output).toContain('SIGKILL');
        expect(await until(() => !listening(port), 3000)).toBe(true);
        expect(pids.filter(alive)).toEqual([]);
    });

    it('kills a listener of this worktree that escaped the tracked process group', async () => {
        // Arrange
        const port = await freePort();
        const repo = scratchRepo({ startCmd: ESCAPES_GROUP });
        const pids = await start({ repo, port });

        // Act
        const { status } = wtServers({ repo, args: ['stop'] });

        // Assert
        expect(status).toBe(0);
        expect(await until(() => !listening(port), 3000)).toBe(true);
        expect(pids.filter(alive)).toEqual([]);
    });

    it('leaves alone a listener on the same port that runs outside the worktree', async () => {
        // Arrange: the tracked server is gone; an unrelated process from another
        // directory now owns the recorded port.
        const port = await freePort();
        const repo = scratchRepo({ startCmd: WELL_BEHAVED });
        const pids = await start({ repo, port });
        for (const pid of pids) process.kill(pid, 'SIGKILL');
        expect(await until(() => !listening(port))).toBe(true);
        const outsider = spawn(
            'python3',
            ['-m', 'http.server', String(port), '--bind', '127.0.0.1'],
            { cwd: '/', detached: true, stdio: 'ignore' }
        );
        outsider.unref();
        const outsiderPid = outsider.pid ?? -1;
        leftoverPids.push(outsiderPid);
        expect(await until(() => listening(port))).toBe(true);

        // Act
        const { status } = wtServers({ repo, args: ['stop'] });

        // Assert
        expect(status).toBe(0);
        expect(alive(outsiderPid)).toBe(true);
        expect(listening(port)).toBe(true);
    });
});
