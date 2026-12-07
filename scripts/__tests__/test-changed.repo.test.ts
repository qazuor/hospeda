/**
 * Tests for `pnpm test:changed` against a real temporary git repository
 * (HOS-2801 T-0.5, AC-F0-7): changed-file discovery, `discoverPackages`, the
 * dry-run plan, git failures and the exit code of a failing package.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    discoverPackages,
    listChangedFiles,
    type Plan,
    run,
    SCRIPTS_PACKAGE_NAME
} from '../test-changed';

let root: string;

function sh(...args: string[]): string {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
}

function write(file: string, content = 'x\n'): void {
    const abs = join(root, file);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content);
}

function pkgJson(name: string): string {
    return JSON.stringify({ name, scripts: { test: 'vitest run' } });
}

/** Captures what `run` prints. */
function capture() {
    const out: string[] = [];
    const err: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...a) => void out.push(a.join(' ')));
    vi.spyOn(console, 'error').mockImplementation((...a) => void err.push(a.join(' ')));
    vi.spyOn(console, 'warn').mockImplementation((...a) => void err.push(a.join(' ')));
    return { out, err };
}

beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'test-changed-'));
    sh('init', '-q', '-b', 'main');
    sh('config', 'user.email', 't@example.com');
    sh('config', 'user.name', 'T');
    sh('config', 'commit.gpgsign', 'false');
    write('pnpm-workspace.yaml', 'packages:\n  - "packages/*"\n  - "apps/*"\n');
    write('packages/payments/package.json', pkgJson('@repo/payments'));
    write('packages/payments/src/a.ts');
    write('packages/payments/src/gone.ts');
    write('packages/utils/package.json', pkgJson('@repo/utils'));
    write('packages/utils/src/u.ts');
    write('packages/utils/src/añadir.test.ts');
    write('scripts/client-tools/cli.ts');
    write('package.json', '{}\n');
    sh('add', '-A');
    sh('commit', '-q', '-m', 'init');
    sh('update-ref', 'refs/remotes/origin/staging', 'HEAD');
});

afterEach(() => {
    vi.restoreAllMocks();
    rmSync(root, { recursive: true, force: true });
});

describe('discoverPackages', () => {
    it('should find workspace packages from the globs and add the scripts pseudo package', () => {
        const packages = discoverPackages({ root });
        expect(packages.map((p) => p.name).sort()).toEqual(
            ['@repo/payments', '@repo/utils', SCRIPTS_PACKAGE_NAME].sort()
        );
        expect(packages.find((p) => p.name === '@repo/payments')).toMatchObject({
            dir: 'packages/payments',
            hasUnitTests: true
        });
    });
});

describe('listChangedFiles', () => {
    it('should include committed, staged and unstaged changes and exclude deleted files', () => {
        // Arrange
        const base = sh('rev-parse', 'HEAD');
        write('packages/payments/src/committed.ts');
        sh('add', 'packages/payments/src/committed.ts');
        sh('commit', '-q', '-m', 'c');
        write('packages/utils/src/staged.ts');
        sh('add', 'packages/utils/src/staged.ts');
        write('packages/payments/src/a.ts', 'changed\n');
        rmSync(join(root, 'packages/payments/src/gone.ts'));

        // Act
        const files = listChangedFiles({ base, root });

        // Assert
        expect(files).toEqual([
            'packages/payments/src/a.ts',
            'packages/payments/src/committed.ts',
            'packages/utils/src/staged.ts'
        ]);
    });

    it('should return non-ASCII names unquoted', () => {
        const base = sh('rev-parse', 'HEAD');
        write('packages/utils/src/añadir.test.ts', 'changed\n');
        expect(listChangedFiles({ base, root })).toEqual(['packages/utils/src/añadir.test.ts']);
    });

    it('should throw instead of returning an empty list when git fails', () => {
        expect(() => listChangedFiles({ base: 'nonexistentref', root })).toThrow(/git .* failed/);
    });
});

describe('run --dry (AC-F0-7)', () => {
    it('should print exactly one package and one file for one changed file', () => {
        // Arrange
        write('packages/payments/src/a.ts', 'changed\n');
        const { out } = capture();

        // Act
        const code = run({ args: ['--dry'], root, env: {} });

        // Assert
        const plan = JSON.parse(out.join('\n')) as Plan;
        expect(code).toBe(0);
        expect(plan.packages).toHaveLength(1);
        expect(plan.packages[0]?.name).toBe('@repo/payments');
        expect(plan.packages[0]?.files).toEqual(['packages/payments/src/a.ts']);
        expect(plan.unowned).toEqual([]);
        expect(plan.workers).toBe(2);
    });

    it('should resolve the base from origin/staging by default and accept --base', () => {
        write('packages/utils/src/u.ts', 'changed\n');
        const { out } = capture();
        const code = run({ args: ['--dry', '--base', 'HEAD'], root, env: {} });
        expect(code).toBe(0);
        expect((JSON.parse(out.join('\n')) as Plan).packages[0]?.name).toBe('@repo/utils');
    });

    it('should leave workers to the config when HOSPEDA_TEST_MAX_WORKERS is set', () => {
        write('packages/utils/src/u.ts', 'changed\n');
        const { out } = capture();
        run({ args: ['--dry'], root, env: { HOSPEDA_TEST_MAX_WORKERS: '6' } });
        const plan = JSON.parse(out.join('\n')) as Plan;
        expect(plan.workers).toBeNull();
    });

    it('should list a bun CLI change as unowned with a note', () => {
        write('scripts/client-tools/cli.ts', 'changed\n');
        const { out } = capture();
        run({ args: ['--dry'], root, env: {} });
        const plan = JSON.parse(out.join('\n')) as Plan;
        expect(plan.packages).toEqual([]);
        expect(plan.unowned).toEqual(['scripts/client-tools/cli.ts']);
        expect(plan.notes.join(' ')).toContain('bun CLI');
    });
});

describe('run failures', () => {
    it('should exit 2 and print git stderr for a bad --base', () => {
        const { err, out } = capture();
        const code = run({ args: ['--dry', '--base', 'nonexistentref'], root, env: {} });
        expect(code).toBe(2);
        expect(err.join('\n')).toContain('test-changed:');
        expect(out).toEqual([]);
    });

    it('should exit 2 for an option-looking --base', () => {
        capture();
        expect(run({ args: ['--base', '-x'], root, env: {} })).toBe(2);
    });

    it('should exit 2 with fetch instructions when origin/staging is missing', () => {
        sh('update-ref', '-d', 'refs/remotes/origin/staging');
        const { err } = capture();
        expect(run({ args: ['--dry'], root, env: {} })).toBe(2);
        expect(err.join('\n')).toContain('git fetch origin staging');
    });

    it('should exit 1 when a package fails but still run the later packages', () => {
        // Arrange
        write('packages/payments/src/a.ts', 'changed\n');
        write('packages/utils/src/u.ts', 'changed\n');
        capture();
        const seen: string[] = [];
        const runCommand = vi.fn(({ argv }: { argv: readonly string[] }) => {
            seen.push(argv.join(' '));
            return argv.includes('@repo/payments') ? 1 : 0;
        });

        // Act
        const code = run({ args: [], root, env: {}, runCommand });

        // Assert
        expect(code).toBe(1);
        expect(runCommand).toHaveBeenCalledTimes(2);
        expect(seen[0]).toContain('@repo/payments');
        expect(seen[1]).toContain('@repo/utils');
    });

    it('should exit 0 when every package passes', () => {
        write('packages/utils/src/u.ts', 'changed\n');
        capture();
        expect(run({ args: [], root, env: {}, runCommand: () => 0 })).toBe(0);
    });

    it('should warn loudly when a root config changed', () => {
        write('package.json', '{"changed":true}\n');
        const { err } = capture();
        run({ args: [], root, env: {}, runCommand: () => 0 });
        expect(err.join('\n')).toContain('ROOT CONFIG CHANGED');
    });
});
