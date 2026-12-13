/**
 * @fileoverview Tests for `scripts/ci/warn-turbo-build-miss.sh`: it runs the real script
 * against fixture turbo logs in both output shapes (GitHub Actions grouped, and
 * prefixed), and warns only for a `cache miss` on a `:build` task.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const repoRoot = path.resolve(import.meta.dirname, '../..');
const script = path.join(repoRoot, 'scripts/ci/warn-turbo-build-miss.sh');
const tempDirs: string[] = [];

afterEach(() => {
    for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** Runs the script over a fixture log (or a missing file when `log` is undefined). */
function runScript({ log }: { readonly log: string | undefined }): {
    readonly status: number | null;
    readonly stdout: string;
} {
    const dir = mkdtempSync(path.join(tmpdir(), 'turbo-miss-'));
    tempDirs.push(dir);
    const file = path.join(dir, 'turbo.log');
    if (log !== undefined) writeFileSync(file, log);
    const result = spawnSync('bash', [script, file], { encoding: 'utf8' });
    return { status: result.status, stdout: result.stdout };
}

describe('warn-turbo-build-miss.sh', () => {
    it('warns on a grouped (GitHub Actions) cache miss of a build task', () => {
        const log = [
            '::group::@repo/schemas:build',
            'cache miss, executing eaa264b0efbfbf97',
            '$ tsup',
            '::endgroup::'
        ].join('\n');
        const { status, stdout } = runScript({ log });
        expect(status).toBe(0);
        expect(stdout).toContain('::warning::1 build task(s) missed the turbo cache');
        expect(stdout).toContain('@repo/schemas:build');
    });

    it('lists every missed build task and ignores the hits between them', () => {
        const log = [
            '::group::@repo/a:build',
            'cache miss, executing 1',
            '::endgroup::',
            '::group::@repo/b:build',
            'cache hit, replaying logs 2',
            '::endgroup::',
            '::group::hospeda-api:build',
            'cache miss, executing 3',
            '::endgroup::'
        ].join('\n');
        const { stdout } = runScript({ log });
        expect(stdout).toContain('::warning::2 build task(s)');
        expect(stdout).toContain('@repo/a:build, hospeda-api:build');
        expect(stdout).not.toContain('@repo/b:build');
    });

    it('stays silent on a grouped cache hit', () => {
        const log = [
            '::group::@repo/schemas:build',
            'cache hit, replaying logs eaa264b0efbfbf97',
            '$ tsup',
            '::endgroup::'
        ].join('\n');
        const { status, stdout } = runScript({ log });
        expect(status).toBe(0);
        expect(stdout).toBe('');
    });

    it('stays silent on a forced run (cache bypass)', () => {
        const log = '::group::@repo/schemas:build\ncache bypass, force executing abc\n::endgroup::';
        expect(runScript({ log }).stdout).toBe('');
    });

    it('warns on a prefixed cache miss of a build task (non-Actions output)', () => {
        const log = '@repo/schemas:build: cache miss, executing eaa264b0efbfbf97\n';
        const { status, stdout } = runScript({ log });
        expect(status).toBe(0);
        expect(stdout).toContain('::warning::1 build task(s)');
        expect(stdout).toContain('@repo/schemas:build');
    });

    it('stays silent on a prefixed cache hit', () => {
        const log = '@repo/schemas:build: cache hit, replaying logs abc\n';
        expect(runScript({ log }).stdout).toBe('');
    });

    it('does not warn on a miss of a non-build task, grouped or prefixed', () => {
        const log = [
            '::group::@repo/test-clock:typecheck',
            'cache miss, executing eaa264b0efbfbf97',
            '::endgroup::',
            '::group::@repo/schemas:test',
            'cache miss, executing 1',
            '::endgroup::',
            '@repo/db:test:coverage: cache miss, executing 2',
            '@repo/db:rebuild: cache miss, executing 3'
        ].join('\n');
        const { status, stdout } = runScript({ log });
        expect(status).toBe(0);
        expect(stdout).toBe('');
    });

    it('does not carry a build group over to a later task after its endgroup', () => {
        const log = [
            '::group::@repo/a:build',
            'cache hit, replaying logs 1',
            '::endgroup::',
            'cache miss, executing 2'
        ].join('\n');
        expect(runScript({ log }).stdout).toBe('');
    });

    it('stays silent on an empty log', () => {
        const { status, stdout } = runScript({ log: '' });
        expect(status).toBe(0);
        expect(stdout).toBe('');
    });

    it('stays silent when the log file does not exist (step was skipped)', () => {
        const { status, stdout } = runScript({ log: undefined });
        expect(status).toBe(0);
        expect(stdout).toBe('');
    });
});
