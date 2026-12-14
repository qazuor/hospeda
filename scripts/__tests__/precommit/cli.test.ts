/**
 * CLI-level tests of the pre-commit runner (HOS-2808, HOS-2799 T-7.1): the hook's real
 * entry point, run as a subprocess.
 *
 * Every other test imports the runner's functions, so none of them could see an entry
 * point that never calls `main`. That is how an `import.meta.url === file://argv[1]`
 * check shipped: the URL is percent-encoded and argv is raw, so under a path with a space
 * or a non-ASCII character the hook skipped every guard and exited 0.
 *
 * The CLI is reached through a symlink whose path holds a space and a non-ASCII
 * character, and the repository it checks lives under such a path too.
 */
import { spawnSync } from 'node:child_process';
import { symlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanGitEnv, createTempRepo, type TempRepo } from './git-repo.js';

const SCRIPTS_DIR = resolve(import.meta.dirname, '../..');
const TSX = resolve(SCRIPTS_DIR, '..', ['node', 'modules'].join('_'), '.bin', 'tsx');

describe('scripts/precommit/cli.ts as a subprocess', () => {
    let repo: TempRepo;
    afterEach(() => repo?.cleanup());

    function runCli(): { readonly status: number | null; readonly output: string } {
        const link = join(repo.base, 'scripts código link');
        symlinkSync(SCRIPTS_DIR, link);
        const result = spawnSync(TSX, [join(link, 'precommit', 'cli.ts')], {
            cwd: repo.root,
            env: cleanGitEnv(),
            encoding: 'utf8'
        });
        return { status: result.status, output: `${result.stdout}${result.stderr}` };
    }

    function setUp(): void {
        repo = createTempRepo({ baseName: 'precommit cli código ', repoDir: 'mi repo' });
        repo.write({ path: 'README.md', content: '# x\n' });
        repo.git({ args: ['add', '-A'] });
        repo.git({ args: ['commit', '-q', '-m', 'base'] });
    }

    it('blocks a staged raw ilike( call (exit 1) under a path with a space and non-ASCII', () => {
        // Arrange
        setUp();
        const file = 'apps/api/src/búsqueda dir/search.ts';
        repo.write({ path: file, content: "const w = ilike(table.name, '%x%');\n" });
        repo.git({ args: ['add', file] });

        // Act
        const { status, output } = runCli();

        // Assert
        expect(status).toBe(1);
        expect(output).toContain('FAIL unsafe-ilike');
        expect(output).toContain(`${file}:1 raw ilike call`);
    });

    it('really runs (prints its summary) and exits 0 for a staged .md file', () => {
        setUp();
        repo.write({ path: 'README.md', content: '# y\n' });
        repo.git({ args: ['add', 'README.md'] });

        const { status, output } = runCli();

        expect(status).toBe(0);
        expect(output).toMatch(/pre-commit guards: 0 of \d+ matched 1 staged path/);
    });
});
