/**
 * Tests for `scripts/measure-test-rss.sh` (HOS-2801 T-0.9). They run the sampler
 * around short `sleep`/`bash` children and parse the summary it prints on stderr.
 */
import { spawn, spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SCRIPT = resolve(import.meta.dirname, '../measure-test-rss.sh');

interface Summary {
    readonly peakRssMb: number;
    readonly peakProcs: number;
    readonly wallS: number;
}

function hasGnuTime(): boolean {
    const r = spawnSync('/usr/bin/time', ['--version'], { encoding: 'utf8' });
    return r.status === 0 && /GNU/.test(`${r.stdout}${r.stderr}`);
}

function measure({ cmd }: { readonly cmd: readonly string[] }) {
    const r = spawnSync('bash', [SCRIPT, ...cmd], { encoding: 'utf8' });
    const match = /peak_rss_mb=(\S+) peak_procs=(\S+) wall_s=(\S+)/.exec(r.stderr);
    const summary: Summary | null = match
        ? {
              peakRssMb: Number(match[1]),
              peakProcs: Number(match[2]),
              wallS: Number(match[3])
          }
        : null;
    return { ...r, summary };
}

describe('measure-test-rss.sh', () => {
    it('should print peak_rss_mb, peak_procs and wall_s for a sleep child', () => {
        // Act
        const r = measure({ cmd: ['sleep', '1'] });

        // Assert
        expect(r.status).toBe(0);
        expect(r.summary).not.toBeNull();
        expect(r.summary?.peakRssMb).toBeGreaterThan(0);
        expect(r.summary?.peakProcs).toBeGreaterThanOrEqual(1);
        expect(r.summary?.wallS).toBeGreaterThanOrEqual(1);
        expect(r.summary?.wallS).toBeLessThan(10);
    });

    it('should print the GNU time maximum resident set size when GNU time exists', () => {
        const r = measure({ cmd: ['sleep', '1'] });
        const match = /time_max_rss_mb=(\S+)/.exec(r.stderr);
        expect(match).not.toBeNull();
        if (hasGnuTime()) expect(Number(match?.[1])).toBeGreaterThan(0);
        else expect(match?.[1]).toBe('unavailable');
    });

    it('should count every process of the group, not only the direct child', () => {
        // time + bash + two sleeps are alive together for the whole 1.5 s.
        const r = measure({ cmd: ['bash', '-c', 'sleep 1.5 & sleep 1.5 & wait'] });
        expect(r.summary?.peakProcs).toBeGreaterThanOrEqual(3);
    });

    it('should propagate the exit code of the command', () => {
        const r = measure({ cmd: ['bash', '-c', 'exit 7'] });
        expect(r.status).toBe(7);
    });

    it('should leave the command stdout clean', () => {
        const r = measure({ cmd: ['echo', 'hello'] });
        expect(r.stdout).toBe('hello\n');
    });

    it('should terminate the command and exit 143 when the script receives TERM', () => {
        // Arrange: a child that ignores TERM, so the KILL after the grace is exercised.
        const child = spawn('bash', [SCRIPT, 'bash', '-c', 'trap "" TERM; sleep 30'], {
            stdio: 'ignore'
        });

        // Act
        return new Promise<void>((done, fail) => {
            setTimeout(() => child.kill('SIGTERM'), 1000);
            child.on('exit', (code) => {
                try {
                    expect(code).toBe(143);
                    done();
                } catch (e) {
                    fail(e);
                }
            });
        });
    });

    it('should exit 2 with a usage message when given no command', () => {
        const r = measure({ cmd: [] });
        expect(r.status).toBe(2);
        expect(r.stderr).toContain('usage:');
    });
});
