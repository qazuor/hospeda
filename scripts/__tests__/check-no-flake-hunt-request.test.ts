/**
 * @fileoverview Tests for the guard that keeps the flake-hunt request file off
 * integration branches (HOS-2803, T-2.9): it fails on a tracked request file, passes
 * without one, is green on the real tree, and is wired into `check:guards` and its own
 * CI Guards step.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { REQUEST_FILE as GUARD_REQUEST_FILE, run } from '../check-no-flake-hunt-request.js';
import { REQUEST_FILE as WORKFLOW_REQUEST_FILE } from '../ci/flake-hunt-inputs.js';

const repoRoot = path.resolve(import.meta.dirname, '../..');
const tempDirs: string[] = [];

afterEach(() => {
    for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** Builds a throwaway git tree; `untracked` files are written but not added. */
function makeTree({
    files,
    untracked = {}
}: {
    readonly files: Readonly<Record<string, string>>;
    readonly untracked?: Readonly<Record<string, string>>;
}): string {
    const root = mkdtempSync(path.join(tmpdir(), 'flake-request-'));
    tempDirs.push(root);
    execFileSync('git', ['init', '-q'], { cwd: root, stdio: 'pipe' });
    const write = (entries: Readonly<Record<string, string>>): void => {
        for (const [file, content] of Object.entries(entries)) {
            mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
            writeFileSync(path.join(root, file), content);
        }
    };
    write(files);
    execFileSync('git', ['add', '-A'], { cwd: root, stdio: 'pipe' });
    write(untracked);
    return root;
}

describe('check-no-flake-hunt-request', () => {
    it('checks the same path the workflow reads', () => {
        expect(GUARD_REQUEST_FILE).toBe(WORKFLOW_REQUEST_FILE);
    });

    it('passes a tree without the request file', () => {
        const root = makeTree({ files: { 'package.json': '{}' } });
        expect(run({ root }).exitCode).toBe(0);
    });

    it('fails a tree that tracks the request file (a PR that carries it)', () => {
        const root = makeTree({ files: { [GUARD_REQUEST_FILE]: '{"package":"x"}' } });
        const result = run({ root });
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain(`FAIL ${GUARD_REQUEST_FILE}`);
        expect(result.output).toContain('start-flake-hunt.sh');
    });

    it('fails a copy at another path too', () => {
        const root = makeTree({ files: { 'apps/api/flake-hunt.request.json': '{}' } });
        expect(run({ root }).output).toContain('FAIL apps/api/flake-hunt.request.json');
    });

    it('ignores an untracked request file and a similar name', () => {
        const root = makeTree({
            files: { 'docs/flake-hunt.request.json.md': 'docs' },
            untracked: { [GUARD_REQUEST_FILE]: '{}' }
        });
        expect(run({ root }).exitCode).toBe(0);
    });

    it('is green on the real repository', () => {
        const result = run({ root: repoRoot });
        expect(result.output).toContain('OK:');
        expect(result.exitCode).toBe(0);
    });
});

describe('wiring', () => {
    it('has its own script and is chained in check:guards', () => {
        const pkg = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8')) as {
            scripts: Record<string, string>;
        };
        expect(pkg.scripts['check:no-flake-hunt-request']).toBe(
            'tsx scripts/check-no-flake-hunt-request.ts'
        );
        expect(pkg.scripts['check:guards']).toContain('pnpm check:no-flake-hunt-request');
    });

    it('runs as its own step in a CI Guards job', () => {
        const ci = readFileSync(path.join(repoRoot, '.github/workflows/ci.yml'), 'utf8');
        expect(ci).toMatch(/^ {8}run: pnpm check:no-flake-hunt-request\s*$/m);
    });
});
