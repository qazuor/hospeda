/**
 * @fileoverview Tests for `scripts/ci/report-in-flight-tests.sh` (HOS-2802 AC-F1-9): it
 * runs the real script over a fixture tree of `<package>/.vitest-report/in-flight.txt`
 * files and warns once per listed file, staying silent when nothing was in flight.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const repoRoot = path.resolve(import.meta.dirname, '../..');
const script = path.join(repoRoot, 'scripts/ci/report-in-flight-tests.sh');
const tempDirs: string[] = [];

afterEach(() => {
    for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** Builds a tree from `{ "<package>": "<in-flight.txt content>" }` and runs the script. */
function run({ packages }: { readonly packages: Readonly<Record<string, string>> }): {
    readonly status: number | null;
    readonly stdout: string;
} {
    const root = mkdtempSync(path.join(tmpdir(), 'in-flight-'));
    tempDirs.push(root);
    for (const [pkg, content] of Object.entries(packages)) {
        const dir = path.join(root, pkg, '.vitest-report');
        mkdirSync(dir, { recursive: true });
        writeFileSync(path.join(dir, 'in-flight.txt'), content);
    }
    const result = spawnSync('bash', [script, root], { encoding: 'utf8' });
    return { status: result.status, stdout: result.stdout };
}

describe('report-in-flight-tests.sh', () => {
    it('warns once per in-flight file, prefixed with its package', () => {
        const { status, stdout } = run({
            packages: { 'apps/api': 'test/a.test.ts\ntest/b.test.ts\n' }
        });
        expect(status).toBe(0);
        const lines = stdout.trim().split('\n');
        expect(lines).toEqual([
            '::warning title=Test file still running when the step ended::apps/api/test/a.test.ts',
            '::warning title=Test file still running when the step ended::apps/api/test/b.test.ts'
        ]);
    });

    it('reports every package that has entries', () => {
        const { stdout } = run({
            packages: { 'apps/api': 'test/a.test.ts\n', 'packages/db': 'test/x.test.ts\n' }
        });
        expect(stdout).toContain('::apps/api/test/a.test.ts');
        expect(stdout).toContain('::packages/db/test/x.test.ts');
    });

    it('is silent when every file is empty', () => {
        const { status, stdout } = run({ packages: { 'apps/api': '', 'packages/db': '\n' } });
        expect(status).toBe(0);
        expect(stdout).toBe('');
    });

    it('is silent and exits 0 when no in-flight file exists', () => {
        const { status, stdout } = run({ packages: {} });
        expect(status).toBe(0);
        expect(stdout).toBe('');
    });
});
